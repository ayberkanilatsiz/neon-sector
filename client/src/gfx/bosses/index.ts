import { BossKind } from '../../../../shared/types.ts';
import { Abyss } from './abyss.ts';
import type { BossContext, BossModel } from './base.ts';
import { Colossus } from './colossus.ts';
import { Overlord } from './overlord.ts';
import { Sentinel } from './sentinel.ts';
import { Serpent } from './serpent.ts';

export function createBossModel(kind: BossKind, ctx: BossContext): BossModel {
  switch (kind) {
    case BossKind.Sentinel: return new Sentinel(ctx);
    case BossKind.Abyss: return new Abyss(ctx);
    case BossKind.Colossus: return new Colossus(ctx);
    case BossKind.Serpent: return new Serpent(ctx);
    case BossKind.Overlord: return new Overlord(ctx);
  }
}
