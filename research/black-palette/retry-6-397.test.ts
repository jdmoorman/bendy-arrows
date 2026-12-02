import { test } from 'vitest';
import { rerunUnknown } from './search';

// Second look at a shape the first pass left unknown.
test('black palette retry 6-397', () => rerunUnknown(6, [397]));
