import { getOrCreateDeliveryToken, readDeliveryToken } from './delivery-token.service';
import { hashToken } from '../utils/crypto';

beforeEach(() => {
  process.env.DATABASE_ENCRYPTION_KEY = 'independent-hermetic-key-'.repeat(3);
});

function database() {
  let row: any = null;
  const deliveryToken = {
    findUnique: jest.fn(async () => row),
    create: jest.fn(async ({ data }) => { row = data; return data; }),
    delete: jest.fn(async () => { row = null; }),
  };
  return { deliveryToken, setRow: (value: any) => { row = value; }, row: () => row };
}

test('revocation and recreation produce a new token while only hashes are stored', async () => {
  const db = database();
  const first = await getOrCreateDeliveryToken(db, 'order-1');
  expect(db.row()).toMatchObject({ orderId: 'order-1', token: hashToken(first.tokenStr), rawToken: null });
  expect(await readDeliveryToken(db, 'order-1')).toEqual(first);
  db.setRow(null);
  const second = await getOrCreateDeliveryToken(db, 'order-1');
  expect(second.tokenStr).not.toBe(first.tokenStr);
  expect(db.row().token).toBe(hashToken(second.tokenStr));
});

test('read is strictly read-only for absent, expired and mismatched records', async () => {
  const db = database();
  expect(await readDeliveryToken(db, 'order-1')).toBeNull();
  db.setRow({ id: 'expired', expiresAt: new Date(0), token: 'old' });
  expect(await readDeliveryToken(db, 'order-1')).toBeNull();
  db.setRow({ id: 'mismatch', expiresAt: new Date(Date.now() + 60000), token: 'invalid' });
  expect(await readDeliveryToken(db, 'order-1')).toBeNull();
  expect(db.deliveryToken.create).not.toHaveBeenCalled();
  expect(db.deliveryToken.delete).not.toHaveBeenCalled();
  await expect(getOrCreateDeliveryToken(db, 'order-1')).rejects.toThrow('regeneración explícita');
  expect(db.deliveryToken.create).not.toHaveBeenCalled();
  expect(db.deliveryToken.delete).not.toHaveBeenCalled();
});
