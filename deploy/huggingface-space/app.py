"""VoxBabel backend entrypoint for Hugging Face Gradio Space.

Docker Spaces are paid; a Gradio Space is a plain Python app on port 7860,
so we run DB migrations then serve the FastAPI app directly with uvicorn.
Space repo layout: contents of backend/ copied to Space root, plus this
app.py, requirements.txt, packages.txt and README.md.
"""

import os
import subprocess
import sys

import uvicorn

try:
    import spaces

    @spaces.GPU
    def _zerogpu_probe():
        return None
except Exception:
    pass

if __name__ == "__main__":
    # Create/update tables on Supabase before serving
    subprocess.run([sys.executable, "-m", "alembic", "upgrade", "head"], check=False)
    uvicorn.run(
        "app.main:app",
        host="0.0.0.0",
        port=int(os.environ.get("PORT", "7860")),
    )
