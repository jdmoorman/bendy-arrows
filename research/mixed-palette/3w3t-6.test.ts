import { test } from 'vitest';
import { run } from './search';

test('mixed palette 3w3t, shard 6', () => run('3w3t', 6, 8));
