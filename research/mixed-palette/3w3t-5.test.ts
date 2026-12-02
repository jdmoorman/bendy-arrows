import { test } from 'vitest';
import { run } from './search';

test('mixed palette 3w3t, shard 5', () => run('3w3t', 5, 8));
