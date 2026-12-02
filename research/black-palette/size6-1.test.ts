import { test } from 'vitest';
import { run } from './search';

test('black palette 6, shard 1', () => run(6, 1, 6));
