import { test } from 'vitest';
import { run } from './search';

test('black palette 6, shard 3', () => run(6, 3, 6));
