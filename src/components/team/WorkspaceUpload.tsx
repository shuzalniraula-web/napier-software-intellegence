import { useCallback, useState } from "react";
import { ArrowRight, CloudUpload, FileText, Folder, Loader2, Play, ShieldCheck, X } from "lucide-react";

type UploadResult = {
  repository: string;
  ingestionId: string;
  files: number;
  skipped: number;
  tooLarge: number;
  notSource: number;
  edges: number;
};

/**
 * Upload a zip file (or individual files) into a team workspace.
 * Napier runs its analysis engine over the uploaded code — the same
 * pipeline GitHub repositories use — so the graph, issues, Co Work
 * and guard all work on uploaded code too. No GitHub connection needed.
 */
export function WorkspaceUpload({ workspaceId }: { workspaceId: string }) {
  const [file, setFile] = useState<File | null>(null);
  const [uploading, setUploading] = useState(false);
  const [result, setResult] = useState<UploadResult | null>(null);
  const [error, setError] = useState("");

  const onDrop = useCallback(
    async (event: React.DragEvent) => {
      event.preventDefault();
      const dropped = event.dataTransfer?.files[0];
      if (dropped) setFile(dropped);
    },
    [],
  );

  const onDragOver = useCallback((event: React.DragEvent) => {
    event.preventDefault();
  }, []);

  const selectFile = (event: React.ChangeEvent<HTMLInputElement>) => {
    setFile(event.target.files?.[0] ?? null);
  };

  const upload = async () => {
    if (!file) return;
    setUploading(true);
    setError("");
    setResult(null);

    const formData = new FormData();
    formData.append("file", file);

    try {
      const response = await fetch(
        `/api/team/workspaces/${encodeURIComponent(workspaceId)}/upload`,
        { method: "POST", body: formData },
      );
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

  if (!file && !result) {
    return (
      <section
        className="border-border border-2 border-dashed rounded-2xl bg-card/50 p-8 sm:p-12 text-center hover:border-primary/40 transition-colors"
        onDrop={onDrop}
        onDragOver={onDragOver}
      >
        <div className="flex flex-col items-center gap-3">
          <CloudUpload className="size-8 text-muted-foreground" />
          <p className="text-sm font-semibold">Drop a zip file here</p>
          <p className="text-xs text-muted-foreground">
            or click to choose a .zip file containing your code
          </p>
        </div>
        <input
          type="file"
          accept=".zip"
          className="sr-only"
          onChange={selectFile}
        />
        <button
          type="button"
          onClick={() => {
            const input = document.querySelector<HTMLInputElement>('input[type="file"]');
            if (input) input.click();
          }}
          className="inline-flex items-center gap-2 rounded-lg border border-border bg-background px-4 py-2 text-xs font-medium transition-colors hover:bg-background hover:border-primary/40"
        >
          <Folder className="size-3.5" /> Choose file
        </button>
        <p className="mt-4 text-[10px] text-muted-foreground leading-relaxed max-w-xs">
          Upload a zip of your code. Napier analyzes it and adds it to this
          workspace — graph, issues, Co Work and guard all work on it.
          No GitHub connection needed.
        </p>
      </section>
    );
  }

  if (file && !result && !error) {
    return (
      <section className="rounded-2xl border border-border bg-card p-5 sm:p-6">
        <div className="flex items-center gap-3 mb-4">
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
          className="w-full bg-primary text-primary-foreground flex items-center justify-center gap-2 rounded-lg px-4 py-2.5 text-xs font-semibold disabled:opacity-60"
        >
          {uploading ? (
            <>
              <Loader2 className="size-4 animate-spin" /> Analyzing…
            </>
          ) : (
            <>
              <Play className="size-4" /> Analyze and add to workspace
            </>
          )}
        </button>
        {error && (
          <p className="mt-3 text-sm text-destructive">{error}</p>
        )}
      </section>
    );
  }

  if (result) {
    return (
      <section className="rounded-2xl border border-border bg-card p-5 sm:p-6">
        <div className="flex items-center gap-3 mb-4">
          <ShieldCheck className="size-5 text-primary" />
          <h2 className="text-sm font-semibold">Analysis complete</h2>
        </div>
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
          <div className="border-border rounded-xl border p-3">
            <p className="text-[10px] font-semibold text-muted-foreground">Files</p>
            <p className="mt-1 font-mono font-semibold">{result.files}</p>
          </div>
          <div className="border-border rounded-xl border p-3">
            <p className="text-[10px] font-semibold text-muted-foreground">Connections</p>
            <p className="mt-1 font-mono font-semibold">{result.edges}</p>
          </div>
          <div className="border-border rounded-xl border p-3">
            <p className="text-[10px] font-semibold text-muted-foreground">Skipped</p>
            <p className="mt-1 font-mono font-semibold">{result.skipped}</p>
          </div>
          <div className="border-border rounded-xl border p-3">
            <p className="text-[10px] font-semibold text-muted-foreground">Too large</p>
            <p className="mt-1 font-mono font-semibold">{result.tooLarge}</p>
          </div>
        </div>
        <p className="mt-4 text-xs text-muted-foreground leading-relaxed">
          The code is now part of this workspace. Open <strong>The Map</strong> to see
          how it fits together, <strong>Issues &amp; PRs</strong> for detected findings,
          or <strong>Co Work</strong> to ask questions about it.
        </p>
        <div className="mt-4 flex items-center gap-2">
          <button
            type="button"
            onClick={() => {
              setResult(null);
              setFile(null);
            }}
            className="inline-flex items-center gap-2 rounded-lg border border-border bg-background px-3 py-2 text-xs font-medium transition-colors hover:bg-background hover:border-primary/40"
          >
            <ArrowRight className="size-3.5" /> Upload another
          </button>
        </div>
      </section>
    );
  }

  if (error && !file) {
    return (
      <section className="rounded-2xl border border-destructive/30 bg-destructive/5 p-5 sm:p-6">
        <p className="text-sm text-destructive">{error}</p>
        <button
          type="button"
          onClick={() => setError("")}
          className="mt-3 inline-flex items-center gap-1 rounded-lg border border-border bg-background px-3 py-2 text-xs font-medium transition-colors hover:bg-background hover:border-primary/40"
        >
          <ArrowRight className="size-3.5" /> Try again
        </button>
      </section>
    );
  }

  return null;
}
