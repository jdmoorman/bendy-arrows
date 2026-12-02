import { test } from 'vitest';
import { run } from './search';

test('black palette 6, shard 5', () => run(6, 5, 6));
