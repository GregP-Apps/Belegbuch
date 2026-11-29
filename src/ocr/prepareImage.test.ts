import { describe, expect, it } from 'vitest';
import { targetSize } from './prepareImage';

describe('targetSize', () => {
  it('scales a large landscape image down to 2000 px on the long side', () => {
    expect(targetSize(4000, 3000)).toEqual({ w: 2000, h: 1500 });
  });
  it('scales a large portrait image down to 2000 px on the long side', () => {
    expect(targetSize(3000, 4000)).toEqual({ w: 1500, h: 2000 });
  });
  it('leaves small images unchanged', () => {
    expect(targetSize(800, 600)).toEqual({ w: 800, h: 600 });
  });
  it('respects a custom maximum', () => {
    expect(targetSize(1000, 500, 100)).toEqual({ w: 100, h: 50 });
  });
});
