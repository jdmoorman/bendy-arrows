import { test } from 'vitest';
import { run } from './search';

test('mixed palette 3w3t, shard 7', () => run('3w3t', 7, 8));
