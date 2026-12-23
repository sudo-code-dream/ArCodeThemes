// Vercel serverless entry — routes /api/* and /auth/* to the theme server.
import { handler, USE_REDIS } from '../theme-server/server.mjs'

if (!USE_REDIS && process.env.VERCEL) {
  console.warn('[fud00] UPSTASH_REDIS_REST_URL / UPSTASH_REDIS_REST_TOKEN are not set — storage will not persist on Vercel')
}

export default async function (req, res) {
  return handler(req, res)
}
