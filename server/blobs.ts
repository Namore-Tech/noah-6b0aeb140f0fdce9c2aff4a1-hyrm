import { promises as fs } from "node:fs";
import path from "node:path";

/**
 * Where uploaded project documents are kept. Keys are document IDs (UUIDs), never user input.
 * - Supabase Storage, private bucket `bp-documents` (production, service-role key only).
 * - Local disk under data/uploads (development and tests).
 */
export interface BlobStore {
  kind: string;
  put(key: string, bytes: Buffer, mime: string): Promise<void>;
  get(key: string): Promise<Buffer | null>;
}

const SAFE_KEY = /^[A-Za-z0-9-]{8,80}$/;
const checkKey = (key: string) => {
  if (!SAFE_KEY.test(key)) throw new Error("Invalid blob key");
  return key;
};

export class MemoryBlobStore implements BlobStore {
  kind = "memory";
  private blobs = new Map<string, Buffer>();
  async put(key: string, bytes: Buffer) {
    this.blobs.set(checkKey(key), bytes);
  }
  async get(key: string) {
    return this.blobs.get(checkKey(key)) ?? null;
  }
}

export class LocalBlobStore implements BlobStore {
  kind = "file";
  constructor(private dir: string) {}
  async put(key: string, bytes: Buffer) {
    await fs.mkdir(this.dir, { recursive: true });
    const file = path.join(this.dir, checkKey(key));
    await fs.writeFile(`${file}.tmp`, bytes);
    await fs.rename(`${file}.tmp`, file);
  }
  async get(key: string) {
    try {
      return await fs.readFile(path.join(this.dir, checkKey(key)));
    } catch (e: any) {
      if (e?.code === "ENOENT") return null;
      throw e;
    }
  }
}

export function supabaseBlobStore(url: string, serviceKey: string, bucket = "bp-documents"): BlobStore {
  let client: any;
  const sb = async () => {
    if (!client) {
      const { createClient } = await import("@supabase/supabase-js");
      client = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
    }
    return client;
  };
  return {
    kind: "supabase",
    async put(key, bytes, mime) {
      const { error } = await (await sb()).storage.from(bucket).upload(checkKey(key), bytes, { contentType: mime, upsert: false });
      if (error) throw new Error(`Supabase Storage: upload failed (${error.message})`);
    },
    async get(key) {
      const { data, error } = await (await sb()).storage.from(bucket).download(checkKey(key));
      if (error) {
        if (/not.?found|404/i.test(`${error.message} ${(error as any).statusCode ?? ""}`)) return null;
        throw new Error(`Supabase Storage: download failed (${error.message})`);
      }
      return Buffer.from(await data.arrayBuffer());
    },
  };
}

export { contentMatchesType } from "../shared/fileTypes";
