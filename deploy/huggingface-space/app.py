"""VoxBabel backend entrypoint for Hugging Face Gradio Space.

Docker Spaces are paid and CPU hardware needs PRO; free ZeroGPU requires a
@spaces.GPU function and a Gradio app. So: register a tiny GPU probe, mount a
minimal Gradio page onto the FastAPI app, run migrations, serve with uvicorn.
Space repo layout: contents of backend/ copied to Space root, plus this
app.py, requirements.txt, packages.txt and README.md.
"""

import os
import subprocess
import sys

import gradio as gr
import spaces
import uvicorn


@spaces.GPU
def _zerogpu_probe():
    return "ok"


def build_app():
    from app.main import app as fastapi_app

    with gr.Blocks(title="VoxBabel Backend") as demo:
        gr.Markdown("# VoxBabel Backend\nAPI docs at `/docs`.")
        btn = gr.Button("GPU probe")
        out = gr.Textbox(label="Result")
        btn.click(fn=_zerogpu_probe, outputs=out)
    return gr.mount_gradio_app(fastapi_app, demo, path="/gradio")


if __name__ == "__main__":
    # Create/update tables on Supabase before serving
    subprocess.run([sys.executable, "-m", "alembic", "upgrade", "head"], check=False)
    uvicorn.run(
        build_app(),
        host="0.0.0.0",
        port=7860,  # HF Space port; PORT env is 7861 on ZeroGPU (in use)
    )
