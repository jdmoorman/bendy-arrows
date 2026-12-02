import { test } from 'vitest';
import { run } from './search';

test('mixed palette 2w3t, shard 1', () => run('2w3t', 1, 2));
