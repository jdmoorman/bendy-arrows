import { test } from 'vitest';
import { run } from './search';

test('mixed palette 3w2t, shard 1', () => run('3w2t', 1, 2));
