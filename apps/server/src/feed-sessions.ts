import { createHash } from 'node:crypto';
import type { FeedMode } from '@gonglun/core';

/** A reader keeps a short-lived order, never cached previews, scores or permissions.
 * Many readers share the same 180 candidate IDs. Intern them and cap the total
 * reference count as well as the number of live orders and unique identifiers. */
type Id = {value:string; uses:number};
type Order = {userId:string; mode:FeedMode; ids:Id[]; expires:number};
const ttl = 10*60_000;

export class FeedSessions {
  private orders = new Map<string,Order>();
  private ids = new Map<string,Id>();
  private size = 0;

  private prune(now:number) {
    for (const [key,order] of this.orders) {
      if (order.expires > now && this.orders.size <= 20_000 && this.size <= 3_000_000 && this.ids.size <= 80_000) break;
      for (const id of order.ids) if (--id.uses === 0) this.ids.delete(id.value);
      this.size -= order.ids.length;
      this.orders.delete(key);
    }
  }

  remember(userId:string, mode:FeedMode, ids:string[]) {
    const now = Date.now();
    const key = createHash('sha256').update(JSON.stringify([userId,mode,ids])).digest('base64url');
    const known = this.orders.get(key);
    if (known && known.expires > now) {
      this.orders.delete(key);
      known.expires = now+ttl;
      this.orders.set(key,known);
    } else {
      this.prune(now);
      const refs = ids.map(value => {
        let id = this.ids.get(value);
        if (!id) this.ids.set(value,id={value,uses:0});
        id.uses++;
        return id;
      });
      this.size+=refs.length;
      this.orders.set(key,{userId,mode,ids:refs,expires:now+ttl});
    }
    this.prune(now);
    return key;
  }

  find(userId:string, mode:FeedMode, key:string) {
    const order=this.orders.get(key);
    if (order && order.userId===userId && order.mode===mode && order.expires>Date.now()) return order.ids;
  }
}
