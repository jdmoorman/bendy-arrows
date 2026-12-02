import { test } from 'vitest';
import { run } from './search';

test('mixed palette 3w3t, shard 1', () => run('3w3t', 1, 8));
