import { test } from 'vitest';
import { run } from './search';

test('black palette 6, shard 2', () => run(6, 2, 6));
