import type { Request, Response, NextFunction } from 'express';

export function researchLocalAccess(req: Request, res: Response, next: NextFunction) {
  const peer = req.socket.remoteAddress ?? '';
  const local = ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(peer);
  const allowed = (process.env.RESEARCH_ALLOWED_ORIGINS || '')
    .split(',')
    .map((x) => x.trim())
    .filter(Boolean);
  const origin = req.get('origin');
  if (!local && (!origin || !allowed.includes(origin))) {
    res.status(403).json({ error: '仅允许本机访问研究计算' });
    return;
  }
  if (origin) {
    try {
      const u = new URL(origin);
      const loopback = ['localhost', '127.0.0.1', '[::1]'].includes(u.hostname);
      const sameHost = u.host === req.get('host');
      const vite = loopback && u.protocol === 'http:' && u.port === '5173';
      if (!(loopback && (sameHost || vite)) && !allowed.includes(origin)) {
        res.status(403).json({ error: '不允许的请求来源' });
        return;
      }
    } catch {
      res.status(403).json({ error: '无效请求来源' });
      return;
    }
  }
  next();
}
