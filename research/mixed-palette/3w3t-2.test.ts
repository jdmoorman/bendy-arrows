import { test } from 'vitest';
import { run } from './search';

test('mixed palette 3w3t, shard 2', () => run('3w3t', 2, 8));
