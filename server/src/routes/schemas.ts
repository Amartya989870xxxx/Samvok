import { z } from 'zod';
import { LANGUAGE_CODES } from '../../../shared/languages';

export const languageCode = z.enum(LANGUAGE_CODES);
export const idParam = z.object({ id: z.coerce.number().int().positive() });
export const sessionIdSchema = z.uuid();
