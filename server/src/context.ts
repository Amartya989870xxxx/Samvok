import type { AppConfig } from './config';
import type { ConversationService } from './conversation/conversationService';
import type { Db } from './db/connection';
import type { ReasoningService } from './reasoning/reasoningService';
import type { SamService } from './sam/samService';
import type { VoiceService } from './voice/voiceService';

export interface AppContext {
  db: Db;
  config: AppConfig;
  voice: VoiceService;
  conversation: ConversationService;
  reasoning: ReasoningService;
  sam: SamService;
}
