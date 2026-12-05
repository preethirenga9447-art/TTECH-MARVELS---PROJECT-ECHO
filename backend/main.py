"""Project Echo FastAPI Backend Entry Point."""

import io
import os
import re
import uuid
from pathlib import Path
from typing import Any

from docx import Document as DocxDocument
from dotenv import load_dotenv
from fastapi import FastAPI, File, Form, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from pydantic import BaseModel, Field
from pypdf import PdfReader

from rag_service import (
    GeminiConfigError,
    GeminiGenerationError,
    RagValidationError,
    answer_question,
    create_genai_client,
    detect_conflicts,
    discover_knowledge,
    get_timeline_decisions,
)

load_dotenv(Path(__file__).with_name(".env"), override=True)

SUPPORTED_EXTENSIONS = {".txt", ".pdf", ".docx"}


class DocumentSummary(BaseModel):
    """Document metadata shape expected by GET /documents."""

    doc_id: str
    title: str
    project: str
    author: str
    date: str


class UploadResponse(BaseModel):
    """Response shape expected by POST /upload."""

    doc_id: str
    chunks: int
    alerts: list[Any] = []


class AskRequest(BaseModel):
    """Request shape expected by POST /ask."""

    question: str
    history: list[dict[str, Any]] = Field(default_factory=list)


class SourceCitation(BaseModel):
    """Source citation shape returned by POST /ask."""

    doc_id: str
    title: str
    snippet: str


class AskResponse(BaseModel):
    """Response shape expected by POST /ask."""

    answer: str
    sources: list[SourceCitation] = Field(default_factory=list)


class DiscoverRequest(BaseModel):
    """Request shape expected by POST /discover."""

    issue_text: str
    project: str = ""


class DiscoverAlert(BaseModel):
    """Alert shape returned by POST /discover."""

    title: str
    why_relevant: str
    solution: str
    source: SourceCitation


class DiscoverResponse(BaseModel):
    """Response shape expected by POST /discover."""

    alerts: list[DiscoverAlert] = Field(default_factory=list)


class TimelineEntry(BaseModel):
    """Decision timeline item shape expected by GET /timeline."""

    date: str
    decision: str
    reason: str
    source: str
    status: str


class ConflictEntry(BaseModel):
    """Conflict item shape expected by GET /conflicts with source citations."""

    topic: str
    old: str
    new: str
    explanation: str
    old_source: SourceCitation
    new_source: SourceCitation


# In-memory document store and extracted caches until Firestore persistence is connected.
documents_store: list[dict[str, Any]] = []
timeline_cache: dict[str, list[dict[str, str]]] = {}
conflicts_cache: dict[str, list[dict[str, Any]]] = {}


def error_response(message: str, status_code: int = 400) -> JSONResponse:
    """Return error payload formatted as {error: message}."""
    return JSONResponse(status_code=status_code, content={"error": message})


def extract_text_from_bytes(raw_bytes: bytes, ext: str) -> str:
    """Extract plain text from .txt, .pdf, or .docx bytes."""
    if ext == ".txt":
        try:
            return raw_bytes.decode("utf-8")
        except UnicodeDecodeError:
            return raw_bytes.decode("latin-1", errors="replace")

    if ext == ".pdf":
        reader = PdfReader(io.BytesIO(raw_bytes))
        pages = [(page.extract_text() or "").strip() for page in reader.pages]
        return "\n\n".join(p for p in pages if p)

    if ext == ".docx":
        doc = DocxDocument(io.BytesIO(raw_bytes))
        parts: list[str] = [p.text.strip() for p in doc.paragraphs if p.text.strip()]
        for table in doc.tables:
            for row in table.rows:
                row_text = " | ".join(cell.text.strip() for cell in row.cells if cell.text.strip())
                if row_text:
                    parts.append(row_text)
        return "\n\n".join(parts)

    raise ValueError(f"Unsupported extension: {ext}")


def chunk_text(text: str, max_chars: int = 700, overlap: int = 100) -> list[str]:
    """Split extracted text into meaningful overlapping chunks."""
    normalized = re.sub(r"\r\n?", "\n", text).strip()
    if not normalized:
        return []

    paragraphs = [re.sub(r"[ \t]+", " ", p).strip() for p in re.split(r"\n\s*\n", normalized) if p.strip()]
    chunks: list[str] = []
    current = ""

    def flush_long_segment(segment: str) -> None:
        start = 0
        length = len(segment)
        while start < length:
            end = min(start + max_chars, length)
            if end < length:
                split_at = segment.rfind(" ", start + max_chars // 2, end)
                if split_at > start:
                    end = split_at
            piece = segment[start:end].strip()
            if piece:
                chunks.append(piece)
            if end >= length:
                break
            start = max(end - overlap, start + 1)

    for para in paragraphs:
        if len(para) > max_chars:
            if current:
                chunks.append(current)
                current = ""
            flush_long_segment(para)
            continue

        candidate = f"{current}\n\n{para}".strip() if current else para
        if len(candidate) <= max_chars:
            current = candidate
        else:
            if current:
                chunks.append(current)
            current = para

    if current:
        chunks.append(current)

    return chunks


def get_allowed_origins() -> list[str]:
    """Return explicit CORS origins configured for local Vite and future hosting."""
    raw = os.getenv("ALLOWED_ORIGINS", "").strip()
    if raw:
        return [origin.strip() for origin in raw.split(",") if origin.strip() and origin.strip() != "*"]
    return [
        "http://localhost:5173",
        "http://127.0.0.1:5173",
    ]


app = FastAPI(
    title="Project Echo API",
    description="AI-Powered Organizational Memory System Backend",
    version="0.1.0",
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=get_allowed_origins(),
    allow_credentials=False,
    allow_methods=["GET", "POST", "PUT", "DELETE", "OPTIONS"],
    allow_headers=["*"],
)


@app.get("/health")
def health_check() -> dict[str, str]:
    """Health check endpoint for local dev and Cloud Run readiness."""
    return {"status": "ok"}


@app.get("/documents", response_model=list[DocumentSummary])
def list_documents() -> list[DocumentSummary]:
    """Return all indexed documents (empty list when none exist)."""
    return [
        DocumentSummary(
            doc_id=doc["doc_id"],
            title=doc["title"],
            project=doc["project"],
            author=doc["author"],
            date=doc["date"],
        )
        for doc in documents_store
    ]


@app.post("/upload", response_model=UploadResponse)
async def upload_document(
    file: UploadFile = File(...),
    project: str = Form(...),
    author: str = Form(...),
    date: str = Form(...),
):
    """Upload a TXT, PDF, or DOCX document, extract text, chunk it, and store metadata."""
    filename = Path(file.filename or "").name
    ext = Path(filename).suffix.lower()

    if not filename or ext not in SUPPORTED_EXTENSIONS:
        return error_response(
            "Unsupported file type. Allowed formats: TXT, PDF, and DOCX.",
            status_code=400,
        )

    clean_project = project.strip()
    clean_author = author.strip()
    clean_date = date.strip()
    if not clean_project or not clean_author or not clean_date:
        return error_response(
            "Fields 'project', 'author', and 'date' are required.",
            status_code=400,
        )

    raw_bytes = await file.read()
    if not raw_bytes:
        return error_response("Uploaded file is empty.", status_code=400)

    try:
        extracted_text = extract_text_from_bytes(raw_bytes, ext).strip()
    except Exception as exc:
        return error_response(
            f"Failed to parse {ext.upper().lstrip('.')} file '{filename}': {exc}",
            status_code=400,
        )

    if not extracted_text:
        return error_response(
            f"No readable text could be extracted from '{filename}'.",
            status_code=400,
        )

    chunks = chunk_text(extracted_text)
    if not chunks:
        return error_response(
            f"Unable to create text chunks from '{filename}'.",
            status_code=400,
        )

    doc_id = f"doc_{uuid.uuid4().hex[:8]}"
    documents_store.append(
        {
            "doc_id": doc_id,
            "title": filename,
            "project": clean_project,
            "author": clean_author,
            "date": clean_date,
            "text": extracted_text,
            "chunks": chunks,
        }
    )
    timeline_cache.clear()
    conflicts_cache.clear()

    return UploadResponse(doc_id=doc_id, chunks=len(chunks), alerts=[])


def _execute_rag_call(fn):
    """Run a RAG service call and map domain exceptions to {error: message} responses."""
    try:
        return fn(), None
    except RagValidationError as exc:
        return None, error_response(str(exc), status_code=400)
    except GeminiConfigError as exc:
        return None, error_response(str(exc), status_code=503)
    except GeminiGenerationError as exc:
        return None, error_response(str(exc), status_code=502)


@app.post("/ask", response_model=AskResponse)
def ask_echo(payload: AskRequest):
    """Answer user questions strictly grounded in uploaded organizational documents."""
    client_factory = getattr(app.state, "genai_client_factory", create_genai_client)
    result, err = _execute_rag_call(
        lambda: answer_question(
            question=payload.question,
            history=payload.history,
            documents_store=documents_store,
            client_factory=client_factory,
        )
    )
    if err is not None:
        return err

    return AskResponse(
        answer=result["answer"],
        sources=[SourceCitation(**src) for src in result.get("sources", [])],
    )


@app.post("/discover", response_model=DiscoverResponse)
def discover_echo(payload: DiscoverRequest):
    """Surface historical solutions from uploaded documents for a reported issue."""
    client_factory = getattr(app.state, "genai_client_factory", create_genai_client)
    result, err = _execute_rag_call(
        lambda: discover_knowledge(
            issue_text=payload.issue_text,
            project=payload.project,
            documents_store=documents_store,
            client_factory=client_factory,
        )
    )
    if err is not None:
        return err

    return DiscoverResponse(
        alerts=[DiscoverAlert(**alert) for alert in result.get("alerts", [])]
    )


@app.get("/timeline", response_model=list[TimelineEntry])
def decision_timeline(project: str = ""):
    """Extract and return organizational decision timeline, optionally filtered by project."""
    client_factory = getattr(app.state, "genai_client_factory", create_genai_client)
    result, err = _execute_rag_call(
        lambda: get_timeline_decisions(
            project=project,
            documents_store=documents_store,
            timeline_cache=timeline_cache,
            client_factory=client_factory,
        )
    )
    if err is not None:
        return err

    return [TimelineEntry(**entry) for entry in result]


@app.get("/conflicts", response_model=list[ConflictEntry])
def list_conflicts():
    """Detect conflicting decisions, policies, or instructions across uploaded documents."""
    client_factory = getattr(app.state, "genai_client_factory", create_genai_client)
    result, err = _execute_rag_call(
        lambda: detect_conflicts(
            documents_store=documents_store,
            conflicts_cache=conflicts_cache,
            client_factory=client_factory,
        )
    )
    if err is not None:
        return err

    return [ConflictEntry(**entry) for entry in result]


