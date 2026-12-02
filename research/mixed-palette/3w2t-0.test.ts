import { test } from 'vitest';
import { run } from './search';

test('mixed palette 3w2t, shard 0', () => run('3w2t', 0, 2));
