import { test } from 'vitest';
import { run } from './search';

test('black palette 6, shard 4', () => run(6, 4, 6));
