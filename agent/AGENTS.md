# Global Agent Guidelines

## Python Practices

- Use **uv** for all environment and dependency management.
  - Create envs with `uv venv`.
  - Install/sync deps with `uv pip install` or `uv sync`.
  - Run commands via `uv run ...`.
- **Never** invoke the system `python`/`python3` directly. Always use `uv run python` (or `uv run` with the desired command).
- Use `pyproject.toml` (PEP 621) for project metadata, dependencies, and tool configuration.
- Lint and format with **ruff** (`uv run ruff check`, `uv run ruff format`).
- Require **type checking** (prefer **pyright**, configured in `pyproject.toml`).
- Use **pytest** for tests (`uv run pytest`).
- For CLI tools prefer `typer` and `rich`
- For progress bars prefer `rich`

## Temp Files

- Use a repo-root `.local/` directory for temporary files (ignored in the global gitignore) or files that we don't want to commit.
