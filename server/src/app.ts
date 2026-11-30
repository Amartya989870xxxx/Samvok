import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import type { AppConfig } from './config';
import type { AppContext } from './context';
import { ConversationService } from './conversation/conversationService';
import type { Db } from './db/connection';
import { resolveAuth } from './middleware/auth';
import { errorHandler, notFoundHandler } from './middleware/errors';
import { ReasoningService } from './reasoning/reasoningService';
import type { ReasoningProvider } from './reasoning/providers';
import { authRoutes } from './routes/auth';
import { businessRoutes, samRoutes } from './routes/business';
import { rebuildKnowledgeIndex } from './sam/knowledge';
import { SamService } from './sam/samService';
import { discountRoutes, orderRoutes } from './routes/commerce';
import { conversationRoutes } from './routes/conversation';
import { productRoutes } from './routes/products';
import { systemRoutes } from './routes/system';
import { voiceRoutes } from './routes/voice';
import { SarvamProvider } from './voice/sarvamProvider';
import { VoiceService } from './voice/voiceService';

export function createContext(
  db: Db,
  config: AppConfig,
  sarvam?: SarvamProvider,
  reasoningProviders?: { gemini?: ReasoningProvider; groq?: ReasoningProvider },
): AppContext {
  const voice = new VoiceService(sarvam ?? new SarvamProvider(config.sarvam), { testPhrasebook: config.testPhrasebook });
  const reasoning = new ReasoningService(config.reasoning, reasoningProviders);
  rebuildKnowledgeIndex(db);
  return { db, config, voice, reasoning, conversation: new ConversationService(db, voice), sam: new SamService(db, config, voice, reasoning) };
}

export function createApp(ctx: AppContext): express.Express {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 'loopback');

  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('Permissions-Policy', 'microphone=(self), camera=(), geolocation=()');
    next();
  });

  const api = express.Router();
  api.use(express.json({ limit: '64kb' }));
  api.use(resolveAuth(ctx.db));
  api.use((_req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    next();
  });
  api.use('/', systemRoutes(ctx));
  api.use('/auth', authRoutes(ctx));
  api.use('/products', productRoutes(ctx));
  api.use('/voice', voiceRoutes(ctx));
  api.use('/conversation', conversationRoutes(ctx));
  api.use('/discount-requests', discountRoutes(ctx));
  api.use('/orders', orderRoutes(ctx));
  api.use('/', businessRoutes(ctx));
  api.use('/sam', samRoutes(ctx));
  api.use(notFoundHandler);
  api.use(errorHandler);
  app.use('/api', api);

  // Production: serve the built React app and fall back to index.html for client routes.
  const indexHtml = path.join(ctx.config.clientDistPath, 'index.html');
  if (fs.existsSync(indexHtml)) {
    app.use(express.static(ctx.config.clientDistPath, { index: false, maxAge: '1h' }));
    app.get(/.*/, (_req, res) => res.sendFile(indexHtml));
  } else {
    app.get('/', (_req, res) => res.type('text').send('Samvok API is running. Build the client (npm run build) or use the Vite dev server on :5173.'));
  }
  app.use(errorHandler);
  return app;
}
