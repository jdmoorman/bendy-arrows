import { test } from 'vitest';
import { run } from './search';

test('black palette 6, shard 0', () => run(6, 0, 6));
