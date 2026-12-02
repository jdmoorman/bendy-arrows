import { test } from 'vitest';
import { run } from './search';

test('mixed palette 3w3t, shard 0', () => run('3w3t', 0, 8));
