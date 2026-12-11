import { useState } from "react";
import { ArrowRight, FileText, Folder, Loader2, Play, X } from "lucide-react";

type UploadResult = {
  repository: string;
  ingestionId: string;
  files: number;
  edges: number;
};

/**
 * Simple upload modal for the graph page. Posts a .zip file to
 * /api/self/upload — no GitHub repo or team workspace required.
 */
export function UploadModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [file, setFile] = useState<File | null>(null);
  const [uploading, setUploading] = useState(false);
  const [result, setResult] = useState<UploadResult | null>(null);
  const [error, setError] = useState("");

  const selectFile = (event: React.ChangeEvent<HTMLInputElement>) => {
    setFile(event.target.files?.[0] ?? null);
    setError("");
    setResult(null);
  };

  const upload = async () => {
    if (!file) return;
    setUploading(true);
    setError("");
    setResult(null);

    const formData = new FormData();
    formData.append("file", file);

    try {
      const response = await fetch("/api/self/upload", {
        method: "POST",
        body: formData,
      });
      const body = (await response.json()) as { error?: string } & Partial<UploadResult>;
      if (!response.ok) throw new Error(body.error ?? "Upload failed.");
      setResult(body as UploadResult);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Upload failed.");
    } finally {
      setUploading(false);
    }
  };

  const removeFile = () => {
    setFile(null);
    setResult(null);
    setError("");
  };

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 grid place-items-center bg-black/60 p-4 backdrop-blur-sm"
      onClick={onClose}
    >
      <section
        role="dialog"
        aria-modal="true"
        aria-labelledby="upload-modal-title"
        className="w-full max-w-md rounded-2xl border border-border bg-card p-6 shadow-2xl sm:p-8"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3">
          <div>
            <p className="text-[10px] font-semibold tracking-normal text-primary">
              Upload files
            </p>
            <h2 id="upload-modal-title" className="mt-1 text-lg font-semibold">
              Bring your own code
            </h2>
            <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
              Upload a .zip file of your code. Napier analyzes it and adds it to
              your personal record — no GitHub connection needed.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close upload"
            className="rounded-lg p-1.5 text-muted-foreground hover:bg-background hover:text-foreground"
          >
            <X className="size-4" />
          </button>
        </div>

        {!file && !result ? (
          <div className="mt-6 flex flex-col items-center gap-3">
            <FileText className="size-8 text-muted-foreground" />
            <p className="text-sm font-semibold">Drop a zip file here</p>
            <p className="text-xs text-muted-foreground">
              or click to choose a .zip file
            </p>
            <input
              type="file"
              accept=".zip"
              className="sr-only"
              onChange={selectFile}
            />
            <button
              type="button"
              onClick={() => {
                const input = document.querySelector<HTMLInputElement>(
                  'input[type="file"]',
                );
                if (input) input.click();
              }}
              className="inline-flex items-center gap-2 rounded-lg border border-border bg-background px-4 py-2 text-xs font-medium transition-colors hover:bg-background hover:border-primary/40"
            >
              <Folder className="size-3.5" /> Choose file
            </button>
            <p className="mt-4 text-[10px] text-muted-foreground leading-relaxed max-w-xs">
              Upload a zip of your code. Napier analyzes it and adds it to your
              personal record. No GitHub connection needed.
            </p>
          </div>
        ) : null}

        {file && !result && !error ? (
          <>
            <div className="mt-4 flex items-center gap-3">
              <FileText className="size-5 text-primary" />
              <div>
                <p className="text-sm font-semibold truncate">{file.name}</p>
                <p className="text-[10px] text-muted-foreground">
                  {(file.size / 1024 / 1024).toFixed(2)} MB
                </p>
              </div>
              <button
                type="button"
                onClick={removeFile}
                className="ml-auto rounded-lg p-1.5 text-muted-foreground hover:bg-background hover:text-foreground"
              >
                <X className="size-3.5" />
              </button>
            </div>
            <button
              type="button"
              onClick={upload}
              disabled={uploading}
              className="mt-3 w-full bg-primary text-primary-foreground flex items-center justify-center gap-2 rounded-lg px-4 py-2.5 text-xs font-semibold disabled:opacity-60"
            >
              {uploading ? (
                <>
                  <Loader2 className="size-4 animate-spin" /> Analyzing…
                </>
              ) : (
                <>
                  <Play className="size-4" /> Analyze and add
                </>
              )}
            </button>
            {error && (
              <p className="mt-3 text-sm text-destructive">{error}</p>
            )}
          </>
        ) : null}

        {result ? (
          <div className="mt-4">
            <div className="flex items-center gap-2 mb-3">
              <span className="text-[10px] font-semibold text-primary">
                Analysis complete
              </span>
            </div>
            <div className="grid grid-cols-3 gap-3 text-xs">
              <div className="border-border rounded-xl border p-3">
                <p className="text-[10px] font-semibold text-muted-foreground">
                  Files
                </p>
                <p className="mt-1 font-mono font-semibold">{result.files}</p>
              </div>
              <div className="border-border rounded-xl border p-3">
                <p className="text-[10px] font-semibold text-muted-foreground">
                  Connections
                </p>
                <p className="mt-1 font-mono font-semibold">{result.edges}</p>
              </div>
              <div className="border-border rounded-xl border p-3">
                <p className="text-[10px] font-semibold text-muted-foreground">
                  Repository
                </p>
                <p className="mt-1 font-mono font-semibold truncate">
                  {result.repository}
                </p>
              </div>
            </div>
            <p className="mt-4 text-xs text-muted-foreground leading-relaxed">
              Your code has been analyzed and saved. It now appears in your
              personal record. You can add it to a team workspace from the team
              dashboard.
            </p>
            <div className="mt-4 flex items-center gap-2">
              <button
                type="button"
                onClick={onClose}
                className="inline-flex items-center gap-2 rounded-lg border border-border bg-background px-3 py-2 text-xs font-medium transition-colors hover:bg-background hover:border-primary/40"
              >
                <ArrowRight className="size-3.5" /> Done
              </button>
            </div>
          </div>
        ) : null}

        {error && !file && !result ? (
          <div className="mt-4 rounded-xl border border-destructive/30 bg-destructive/5 p-4">
            <p className="text-sm text-destructive">{error}</p>
            <button
              type="button"
              onClick={() => setError("")}
              className="mt-3 inline-flex items-center gap-1 rounded-lg border border-border bg-background px-3 py-2 text-xs font-medium transition-colors hover:bg-background hover:border-primary/40"
            >
              <ArrowRight className="size-3.5" /> Try again
            </button>
          </div>
        ) : null}
      </section>
    </div>
  );
}
