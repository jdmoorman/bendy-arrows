import { test } from 'vitest';
import { run } from './search';

test('mixed palette 3w3t, shard 4', () => run('3w3t', 4, 8));
