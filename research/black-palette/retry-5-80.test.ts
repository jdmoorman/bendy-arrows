import { test } from 'vitest';
import { rerunUnknown } from './search';

// Second look at a shape the first pass left unknown.
test('black palette retry 5-80', () => rerunUnknown(5, [80]));
