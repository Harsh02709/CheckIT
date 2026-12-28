"""Read a bounded ZIP from disk or an unauthenticated GitHub codeload request."""

import hashlib
import io
import os
from pathlib import Path
import re
import stat
import time
import urllib.error
import urllib.parse
import urllib.request
import zipfile
import zlib

ARCHIVE_LIMIT = 5 * 1024 * 1024
UNPACKED_LIMIT = 16 * 1024 * 1024
FILE_LIMIT = 1024


class ImportFailure(Exception):
    """A bounded message suitable for display in a run's stage log."""


class NoRedirects(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None


def github_archive(repository, ref):
    """Only public GitHub archives. No Git credentials, submodule fetch or hooks."""
    if not isinstance(repository, str) or not re.fullmatch(
        r"[A-Za-z0-9][A-Za-z0-9-]{0,38}/[A-Za-z0-9_.-]{1,100}", repository
    ) or repository.split("/")[1] in (".", ".."):
        raise ImportFailure("Use a GitHub repository in owner/name form")
    if (not isinstance(ref, str) or len(ref) > 180 or ".." in ref
            or not re.fullmatch(r"[A-Za-z0-9_][A-Za-z0-9_./-]*", ref)
            or "//" in ref or ref.endswith(("/", "."))):
        raise ImportFailure("Use a simple GitHub branch, tag or commit")
    url = f"https://codeload.github.com/{repository}/zip/{urllib.parse.quote(ref)}"
    chunks = bytearray()
    deadline = time.monotonic() + 20
    try:
        with urllib.request.build_opener(NoRedirects).open(url, timeout=8) as source:
            if source.status != 200 or source.headers.get_content_type() != "application/zip":
                raise ImportFailure("GitHub did not return a ZIP archive")
            while chunk := source.read(65536):
                if len(chunks) + len(chunk) > ARCHIVE_LIMIT:
                    raise ImportFailure("GitHub ZIP exceeds the 5 MiB limit")
                if time.monotonic() > deadline:
                    raise ImportFailure("GitHub download timed out")
                chunks.extend(chunk)
    except (urllib.error.URLError, OSError) as exc:
        raise ImportFailure("Could not download this public GitHub repository and ref") from exc
    return bytes(chunks)


def ingest(request, side):
    if request["scenario"] == "github":
        payload = github_archive(request["repository"], request[side + "Ref"])
    elif request["scenario"] == "zip":
        path = Path(request[side + "Path"])
        if not path.is_absolute() or not stat.S_ISREG(path.lstat().st_mode):
            raise ImportFailure("Expected a regular uploaded ZIP")
        with os.fdopen(os.open(path, os.O_RDONLY | os.O_NOFOLLOW), "rb") as source:
            payload = source.read(ARCHIVE_LIMIT + 1)
    else:
        raise ImportFailure("Unsupported source")
    if not 0 < len(payload) <= ARCHIVE_LIMIT:
        raise ImportFailure("Expected a nonempty ZIP of at most 5 MiB")
    return payload, hashlib.sha256(payload).hexdigest()


def _entry(entry):
    original = entry.orig_filename
    pieces = original.removesuffix("/").split("/")
    if (len(original) > 240 or len(pieces) > 16 or original != entry.filename
            or any(piece in ("", ".", "..") for piece in pieces)
            or not re.fullmatch(r"[A-Za-z0-9_./@ +()-]+", original)):
        raise ImportFailure("Unsafe ZIP path or unsupported file name")
    mode = stat.S_IFMT(entry.external_attr >> 16)
    expected = stat.S_IFDIR if entry.is_dir() else stat.S_IFREG
    if (mode not in (0, expected) or entry.flag_bits & 1
            or entry.compress_type not in (zipfile.ZIP_STORED, zipfile.ZIP_DEFLATED)
            or (entry.is_dir() and entry.file_size)):
        raise ImportFailure("Only plain directories and unencrypted regular files are supported")
    if any(p.lower() in (".git", ".ssh", ".aws", ".npmrc", "node_modules")
           or p.lower().startswith(".env") for p in pieces):
        raise ImportFailure("Remove credential files, VCS metadata and dependencies from the ZIP")
    return pieces


def check_root_name(name):
    if (not isinstance(name, str) or len(name) > 120 or ".." in name
            or name.count("/") >= 12
            or any(not re.fullmatch(r"[A-Za-z0-9_][A-Za-z0-9_.-]*", part)
                   for part in name.split("/"))):
        raise ImportFailure("Use a simple repository-relative project directory")


def extract(payload, destination, github=False, ref="", subdir=None, kind="api"):
    """Validate the complete archive, then select the directory to mount."""
    if subdir is not None:
        if not github:
            raise ImportFailure("Only GitHub snapshots support project directories")
        check_root_name(subdir)
    if not 0 < len(payload) <= ARCHIVE_LIMIT:
        raise ImportFailure("Invalid archive size")
    try:
        with zipfile.ZipFile(io.BytesIO(payload)) as archive:
            infos = archive.infolist()
            if not 1 <= len(infos) <= FILE_LIMIT:
                raise ImportFailure("ZIP must contain between 1 and 1024 entries")
            entries = [(i, _entry(i)) for i in infos]
            paths = set()
            for _, parts in entries:
                # Count implicitly created directories against the inode cap.
                paths.update(tuple(parts[:n]) for n in range(1, len(parts) + 1))
                if len(paths) > FILE_LIMIT:
                    raise ImportFailure("ZIP exceeds 1024 total files and directories")
            if sum(i.file_size for i in infos) > UNPACKED_LIMIT:
                raise ImportFailure("Extracted archive exceeds 16 MiB")
            commit = ""
            if github:
                if not re.fullmatch(rb"[0-9a-f]{40}", archive.comment):
                    raise ImportFailure("GitHub archive has no commit identifier")
                commit = archive.comment.decode("ascii")
                if re.fullmatch("[0-9A-Fa-f]{40}", ref) and ref.lower() != commit:
                    raise ImportFailure("Snapshot does not match the requested commit")
            # Accept either a project root or the single wrapper from codeload.
            strip = (all(len(parts) > 1 or i.is_dir() for i, parts in entries)
                     and len({p[0] for _, p in entries}) == 1)
            if github and not strip:
                raise ImportFailure("Unexpected GitHub archive layout")
            destination.mkdir(mode=0o700)
            seen = set()
            remaining = UNPACKED_LIMIT
            for info, parts in entries:
                key = "/".join(parts).casefold()
                if key in seen:
                    raise ImportFailure("Duplicate paths in archive")
                seen.add(key)
                path = destination.joinpath(*parts[int(strip):])
                if info.is_dir():
                    path.mkdir(parents=True, exist_ok=True)
                    continue
                path.parent.mkdir(parents=True, exist_ok=True)
                with archive.open(info) as src, path.open("xb") as dst:
                    while chunk := src.read(65536):
                        remaining -= len(chunk)
                        if remaining < 0:
                            raise ImportFailure("Expanded ZIP exceeds 16 MiB")
                        dst.write(chunk)
                    if dst.tell() != info.file_size:
                        raise ImportFailure("Incomplete ZIP entry")
                path.chmod(0o444)
        project = destination
        if subdir is not None:
            for part in subdir.split("/"):
                project = project / part
                if project.is_symlink() or not project.is_dir():
                    raise ImportFailure("Project directory not found in this GitHub snapshot")
        if kind not in ("api", "web"):
            raise ImportFailure("Unknown project type")
        entry = project / ("index.html" if kind == "web" else "server.mjs")
        if entry.is_symlink() or not entry.is_file():
            raise ImportFailure(f"The {kind} profile requires {entry.name} at the project root")
        # Non-root container reads the mount. Parent stays private to the controller.
        for root, _, _ in os.walk(project):
            os.chmod(root, 0o755)
        return commit, project
    except (OSError, ValueError, RuntimeError, EOFError, zipfile.BadZipFile, zlib.error) as exc:
        raise ImportFailure("Corrupt ZIP, conflicting entries or extraction failed") from exc
