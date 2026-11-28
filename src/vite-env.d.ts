/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_REACT_APP_SOLANA_RPC_URL?: string;
  readonly VITE_SOLANA_CLUSTER?: string;
  readonly VITE_API_URL?: string;
  readonly VITE_BUILDPROOF_PROGRAM_ID?: string;
  readonly VITE_ROUTER?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
