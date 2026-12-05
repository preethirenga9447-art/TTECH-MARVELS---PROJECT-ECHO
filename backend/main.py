"""Project Echo FastAPI Backend Entry Point."""

import datetime as dt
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
    GeminiRateLimitError,
    RagValidationError,
    answer_question,
    create_genai_client,
    detect_conflicts,
    discover_knowledge,
    get_gemini_config,
    get_timeline_decisions,
)
from supabase_client import (
    SupabaseConfigError,
    SupabaseQueryError,
    SupabaseStore,
    get_supabase_client,
    get_supabase_config,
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


# In-process short-circuit caches synced with Supabase persistence.
timeline_cache: dict[str, list[dict[str, str]]] = {}
conflicts_cache: dict[str, list[dict[str, Any]]] = {}


def get_store() -> SupabaseStore:
    """Return a SupabaseStore backed by the configured or test-injected client."""
    factory = getattr(app.state, "supabase_client_factory", None)
    if factory is not None:
        secret = os.getenv("SUPABASE_SECRET_KEY", "").strip()
        return SupabaseStore(factory(), secrets_to_redact=(secret,) if secret else ())
    _, key = get_supabase_config()
    return SupabaseStore(get_supabase_client(), secrets_to_redact=(key,))


def _execute_db_call(fn):
    """Run a Supabase store call and map configuration/query errors to {error: message}."""
    try:
        return fn(), None
    except SupabaseConfigError as exc:
        return None, error_response(str(exc), status_code=503)
    except SupabaseQueryError as exc:
        return None, error_response(str(exc), status_code=502)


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


@app.get("/health/db")
def database_health_check():
    """Verify live Supabase PostgreSQL connectivity."""
    try:
        store = get_store()
        return store.check_connection()
    except (SupabaseConfigError, SupabaseQueryError) as exc:
        return JSONResponse(
            status_code=503,
            content={
                "status": "error",
                "database": "disconnected",
                "error": str(exc),
            },
        )


@app.get("/documents", response_model=list[DocumentSummary])
def list_documents():
    """Return all indexed documents (empty list when none exist)."""
    docs, err = _execute_db_call(lambda: get_store().list_documents())
    if err is not None:
        return err
    return [
        DocumentSummary(
            doc_id=doc["doc_id"],
            title=doc["title"],
            project=doc["project"],
            author=doc["author"],
            date=doc["date"],
        )
        for doc in docs
    ]


@app.post("/upload", response_model=UploadResponse)
async def upload_document(
    file: UploadFile = File(...),
    project: str = Form(...),
    author: str = Form(...),
    date: str = Form(...),
):
    """Upload a TXT, PDF, or DOCX document, extract text, chunk it, and persist to Supabase."""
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

    try:
        normalized_date = dt.date.fromisoformat(clean_date).isoformat()
    except ValueError:
        return error_response(
            "Field 'date' must be in YYYY-MM-DD format.",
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
    _, err = _execute_db_call(
        lambda: get_store().save_document(
            doc_id=doc_id,
            title=filename,
            project=clean_project,
            author=clean_author,
            date=normalized_date,
            extracted_text=extracted_text,
            chunks=chunks,
        )
    )
    if err is not None:
        return err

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
    except GeminiRateLimitError as exc:
        return None, error_response(str(exc), status_code=429)
    except GeminiGenerationError as exc:
        return None, error_response(str(exc), status_code=502)


@app.post("/ask", response_model=AskResponse)
def ask_echo(payload: AskRequest):
    """Answer user questions strictly grounded in uploaded organizational documents."""
    corpus, db_err = _execute_db_call(lambda: get_store().load_documents_corpus())
    if db_err is not None:
        return db_err

    client_factory = getattr(app.state, "genai_client_factory", create_genai_client)
    result, err = _execute_rag_call(
        lambda: answer_question(
            question=payload.question,
            history=payload.history,
            documents_store=corpus,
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
    corpus, db_err = _execute_db_call(lambda: get_store().load_documents_corpus())
    if db_err is not None:
        return db_err

    client_factory = getattr(app.state, "genai_client_factory", create_genai_client)
    result, err = _execute_rag_call(
        lambda: discover_knowledge(
            issue_text=payload.issue_text,
            project=payload.project,
            documents_store=corpus,
            client_factory=client_factory,
        )
    )
    if err is not None:
        return err

    return DiscoverResponse(
        alerts=[DiscoverAlert(**alert) for alert in result.get("alerts", [])]
    )


def _corpus_cache_key(corpus: list[dict[str, Any]]) -> str:
    _, model_name = get_gemini_config()
    doc_ids = sorted(str(d.get("doc_id", "")) for d in corpus if d.get("doc_id"))
    return f"{model_name}::" + "|".join(doc_ids)


@app.get("/timeline", response_model=list[TimelineEntry])
def decision_timeline(project: str = ""):
    """Extract and return organizational decision timeline, optionally filtered by project."""
    store, db_err = _execute_db_call(get_store)
    if db_err is not None:
        return db_err

    corpus, db_err = _execute_db_call(store.load_documents_corpus)
    if db_err is not None:
        return db_err

    if not corpus:
        return []

    clean_project = project.strip()
    if clean_project:
        matching_docs = [
            d
            for d in corpus
            if str(d.get("project", "")).strip().lower() == clean_project.lower()
        ]
        if not matching_docs:
            return []

    persisted, db_err = _execute_db_call(lambda: store.load_decisions(corpus, project=clean_project))
    if db_err is not None:
        return db_err
    if persisted is not None:
        return [TimelineEntry(**entry) for entry in persisted]

    client_factory = getattr(app.state, "genai_client_factory", create_genai_client)
    cache_keys_before = set(timeline_cache.keys())
    result, err = _execute_rag_call(
        lambda: get_timeline_decisions(
            project=project,
            documents_store=corpus,
            timeline_cache=timeline_cache,
            client_factory=client_factory,
        )
    )
    if err is not None:
        return err

    cache_key = _corpus_cache_key(corpus)
    if cache_key not in cache_keys_before and cache_key in timeline_cache:
        full_entries = timeline_cache[cache_key]
        if full_entries:
            _, save_err = _execute_db_call(lambda: store.replace_decisions(full_entries, corpus))
            if save_err is not None:
                return save_err

    return [TimelineEntry(**entry) for entry in result]


@app.get("/conflicts", response_model=list[ConflictEntry])
def list_conflicts():
    """Detect conflicting decisions, policies, or instructions across uploaded documents."""
    store, db_err = _execute_db_call(get_store)
    if db_err is not None:
        return db_err

    corpus, db_err = _execute_db_call(store.load_documents_corpus)
    if db_err is not None:
        return db_err

    if not corpus:
        return []

    persisted, db_err = _execute_db_call(lambda: store.load_conflicts(corpus))
    if db_err is not None:
        return db_err
    if persisted is not None:
        return [ConflictEntry(**entry) for entry in persisted]

    client_factory = getattr(app.state, "genai_client_factory", create_genai_client)
    cache_keys_before = set(conflicts_cache.keys())
    result, err = _execute_rag_call(
        lambda: detect_conflicts(
            documents_store=corpus,
            conflicts_cache=conflicts_cache,
            client_factory=client_factory,
        )
    )
    if err is not None:
        return err

    cache_key = _corpus_cache_key(corpus)
    if cache_key not in cache_keys_before and result:
        _, save_err = _execute_db_call(lambda: store.replace_conflicts(result, corpus))
        if save_err is not None:
            return save_err

    return [ConflictEntry(**entry) for entry in result]


