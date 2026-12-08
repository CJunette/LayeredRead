"""Rebuild an index and source copies into a NEW data directory.

Usage: cd backend && uv run python rebuild_library_index.py /path/to/library /path/to/new-data
The destination is never allowed to contain an existing reading.db.
"""
import argparse
from pathlib import Path
from app.storage import rebuild_index

parser = argparse.ArgumentParser(description='Rebuild LayeredRead index from a library archive')
parser.add_argument('library', type=Path)
parser.add_argument('destination', type=Path)
args = parser.parse_args()
print(rebuild_index(args.library, args.destination))
