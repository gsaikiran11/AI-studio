import express, { type Request, type Response } from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const IS_PROD = process.env.NODE_ENV === 'production';
const PORT = IS_PROD ? Number(process.env.PORT || 3000) : 3000;

const BHUNAKSHA_ORIGIN = 'https://bhunaksha.ap.gov.in';
const BHUNAKSHA_WEBLAND_PATH = '/bhunakshalpm/rest/ManagementService/getweblanddata';

const VSRNO_RE = /^\d{1,20}$/;
const STATE_RE = /^\d{1,4}$/;
const GIS_CODE_RE = /^[a-zA-Z0-9_-]{1,40}$/;
const PLOT_NO_RE = /^[a-zA-Z0-9_./-]{1,40}$/;

function pickSingleQueryParam(val: unknown): string {
  if (typeof val === 'string') return val.trim();
  if (Array.isArray(val) && typeof val[0] === 'string') return val[0].trim();
  return '';
}

async function startServer() {
  const app = express();
  app.disable('x-powered-by');

  app.get('/api/health', (_req: Request, res: Response) => {
    res.json({ ok: true });
  });

  /**
   * Standalone server-side proxy for AP Bhunaksha Webland REST API.
   * Strictly locks host & path to bhunaksha.ap.gov.in and validates all query parameters.
   */
  app.get('/api/bhunaksha/webland', async (req: Request, res: Response) => {
    const vsrno = pickSingleQueryParam(req.query.vsrno || req.query.village);
    const plotNo = pickSingleQueryParam(req.query.plotNo || req.query.plot);
    const rawGisCode = pickSingleQueryParam(req.query.gisCode);
    const gisCode = rawGisCode || (VSRNO_RE.test(vsrno) ? `B${vsrno}_` : '');
    const state = pickSingleQueryParam(req.query.state) || '28';

    if (!VSRNO_RE.test(vsrno)) {
      res.status(400).json({ ok: false, error: 'Invalid or missing numeric vsrno village code.' });
      return;
    }
    if (!PLOT_NO_RE.test(plotNo)) {
      res.status(400).json({ ok: false, error: 'Invalid or missing plotNo parameter.' });
      return;
    }
    if (!GIS_CODE_RE.test(gisCode)) {
      res.status(400).json({ ok: false, error: 'Invalid gisCode parameter.' });
      return;
    }
    if (!STATE_RE.test(state)) {
      res.status(400).json({ ok: false, error: 'Invalid state code parameter.' });
      return;
    }

    const upstreamUrl = new URL(BHUNAKSHA_WEBLAND_PATH, BHUNAKSHA_ORIGIN);
    upstreamUrl.searchParams.set('vsrno', vsrno);
    upstreamUrl.searchParams.set('gisCode', gisCode);
    upstreamUrl.searchParams.set('plotNo', plotNo);
    upstreamUrl.searchParams.set('state', state);

    try {
      const upstreamResp = await fetch(upstreamUrl.toString(), {
        method: 'GET',
        headers: {
          Accept: 'application/json, text/plain, */*',
          'Accept-Language': 'en-IN,en;q=0.9,te;q=0.8',
          'User-Agent':
            'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
          Referer: `${BHUNAKSHA_ORIGIN}/bhunakshalpm/`,
          Origin: BHUNAKSHA_ORIGIN,
        },
        signal: AbortSignal.timeout(8000),
      });

      const rawText = await upstreamResp.text();

      if (!upstreamResp.ok) {
        res.status(200).json({
          ok: false,
          upstreamError: true,
          errorCode: 'UPSTREAM_HTTP_ERROR',
          upstreamStatus: upstreamResp.status,
          error: `Bhunaksha server returned HTTP ${upstreamResp.status}.`,
        });
        return;
      }

      const trimmed = rawText.trim();
      let parsed: unknown = null;
      let format: 'json' | 'text' = 'text';

      if (trimmed.startsWith('{') || trimmed.startsWith('[') || trimmed.startsWith('"')) {
        try {
          parsed = JSON.parse(trimmed);
          if (typeof parsed === 'string') {
            const inner = parsed.trim();
            if (inner.startsWith('{') || inner.startsWith('[')) {
              parsed = JSON.parse(inner);
            }
          }
          format = 'json';
        } catch {
          parsed = rawText;
          format = 'text';
        }
      } else {
        parsed = rawText;
        format = 'text';
      }

      res.setHeader('Cache-Control', 'no-store');
      res.status(200).json({
        ok: true,
        format,
        vsrno,
        gisCode,
        plotNo,
        state,
        data: parsed,
      });
    } catch (err) {
      const isTimeout =
        err instanceof Error && (err.name === 'TimeoutError' || err.name === 'AbortError');
      res.setHeader('Cache-Control', 'no-store');
      res.status(200).json({
        ok: false,
        upstreamError: true,
        errorCode: isTimeout ? 'UPSTREAM_TIMEOUT' : 'UPSTREAM_UNREACHABLE',
        error: isTimeout
          ? 'Bhunaksha server timed out (AP NIC often blocks non-Indian cloud IPs).'
          : 'Backend cannot connect to bhunaksha.ap.gov.in from this server region.',
      });
    }
  });

  if (!IS_PROD) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir, { index: false }));
    app.get('*', (req: Request, res: Response) => {
      if (req.path.startsWith('/api/')) {
        res.status(404).json({ ok: false, error: 'Not found' });
        return;
      }
      const indexFile = path.join(distDir, 'index.html');
      if (fs.existsSync(indexFile)) {
        res.sendFile(indexFile);
      } else {
        res.status(404).send('Build artifacts not found.');
      }
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Web Map Survey Pro server listening on http://0.0.0.0:${PORT}`);
  });
}

void startServer();
