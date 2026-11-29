import { createContext, useCallback, useContext, useRef, useState, type ReactNode } from "react";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";

interface ConfirmOptions {
  title: string;
  description?: string;
  confirmLabel?: string;
  destructive?: boolean;
  /** Ask for a short text (e.g. a reason). Resolves with the text, or null when cancelled. */
  input?: { label: string; placeholder?: string; minLength?: number };
}

type Resolver = (v: string | boolean | null) => void;
const Ctx = createContext<((o: ConfirmOptions) => Promise<string | boolean | null>) | null>(null);

/** In-app replacement for window.confirm / window.prompt (styled, accessible, sandbox-safe). */
export function ConfirmProvider({ children }: { children: ReactNode }) {
  const [opts, setOpts] = useState<ConfirmOptions | null>(null);
  const [text, setText] = useState("");
  const resolver = useRef<Resolver | null>(null);

  const ask = useCallback((o: ConfirmOptions) => {
    setText("");
    setOpts(o);
    return new Promise<string | boolean | null>((res) => (resolver.current = res));
  }, []);

  const close = (v: string | boolean | null) => {
    resolver.current?.(v);
    resolver.current = null;
    setOpts(null);
  };

  const min = opts?.input?.minLength ?? 0;
  return (
    <Ctx.Provider value={ask}>
      {children}
      <Dialog open={!!opts} onOpenChange={(o) => !o && close(opts?.input ? null : false)}>
        <DialogContent className="max-w-md">
          <form
            className="space-y-4"
            onSubmit={(e) => {
              e.preventDefault();
              close(opts?.input ? text.trim() : true);
            }}
          >
            <DialogHeader>
              <DialogTitle>{opts?.title}</DialogTitle>
              {opts?.description && <DialogDescription>{opts.description}</DialogDescription>}
            </DialogHeader>
            {opts?.input && (
              <Textarea autoFocus rows={2} aria-label={opts.input.label} placeholder={opts.input.placeholder} value={text} onChange={(e) => setText(e.target.value)} />
            )}
            <DialogFooter>
              <Button type="button" variant="ghost" onClick={() => close(opts?.input ? null : false)}>
                Cancel
              </Button>
              <Button type="submit" variant={opts?.destructive ? "destructive" : "default"} disabled={!!opts?.input && text.trim().length < min}>
                {opts?.confirmLabel ?? "Confirm"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </Ctx.Provider>
  );
}

export function useConfirm() {
  const ask = useContext(Ctx);
  if (!ask) throw new Error("useConfirm must be used inside ConfirmProvider");
  return {
    confirm: async (o: Omit<ConfirmOptions, "input">) => (await ask(o)) === true,
    prompt: async (o: ConfirmOptions & { input: NonNullable<ConfirmOptions["input"]> }) => {
      const v = await ask(o);
      return typeof v === "string" ? v : null;
    },
  };
}
