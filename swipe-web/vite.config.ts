import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// https://vite.dev/config/
export default defineConfig({
  plugins: [react()],
  server: {
    // Reachable from outside the container (GitHub Codespaces' port-forwarding
    // proxy connects from a different host, not just localhost) — needed for
    // real-world testing from a laptop via the forwarded *.app.github.dev URL,
    // not just this environment's own localhost.
    host: true,
    // Vite 5+ rejects requests whose Host header it doesn't recognize, as a
    // DNS-rebinding protection. The Codespaces proxy presents the forwarded
    // domain as the Host header, which Vite would otherwise block outright.
    allowedHosts: ['.app.github.dev'],
  },
})
