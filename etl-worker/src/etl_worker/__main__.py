"""Punto de entrada: `python -m etl_worker --dry-run`."""

from etl_worker.cli import main

if __name__ == "__main__":
    raise SystemExit(main())
