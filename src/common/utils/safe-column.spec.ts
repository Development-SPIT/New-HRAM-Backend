import {
  assertColumn,
  assertKnownColumn,
  getRelationColumns,
  InvalidColumnException,
} from './safe-column';

/** NA-4112: client column names must never reach SQL unchecked. */
const qb = {
  expressionMap: {
    aliases: [
      {
        name: 'item',
        hasMetadata: true,
        metadata: {
          columns: [
            { propertyName: 'item_name', databaseName: 'item_name' },
            { propertyName: 'label', databaseName: 'label_db' },
            { propertyName: 'password', databaseName: 'password' },
          ],
        },
      },
      { name: 'raw', hasMetadata: false },
    ],
  },
};

const ATTACKS: any[] = [
  'x; SELECT pg_sleep(2)',
  'item_name = 1 AND (SELECT 1 FROM pg_sleep(2)) IS NULL --',
  'item_name)--',
  '"item_name"',
  'item.item_name',
  'item_name::text',
  "item_name'",
  'a b',
  '',
  '1abc',
  'no_such_column',
  ['item_name'],
  { column: 'item_name' },
  5,
  null,
  undefined,
];

describe('NA-4112 safe column check', () => {
  it.each(['item_name', 'label', 'label_db', ' item_name '])(
    'allows the real column %p',
    (name) => {
      expect(() => assertColumn(qb, 'item', name)).not.toThrow();
    },
  );

  it.each(ATTACKS.map((a) => [a]))('rejects %p', (name) => {
    expect(() => assertColumn(qb, 'item', name)).toThrow(InvalidColumnException);
    expect(() => assertKnownColumn(new Set(['item_name']), name)).toThrow(
      InvalidColumnException,
    );
  });

  it('answers with status 400', () => {
    expect(new InvalidColumnException().getStatus()).toBe(400);
  });

  it('refuses sensitive columns', () => {
    expect(() => assertColumn(qb, 'item', 'password')).toThrow(
      InvalidColumnException,
    );
  });

  it('fails closed for an unknown alias or an alias without an entity', () => {
    expect(() => assertColumn(qb, 'other', 'item_name')).toThrow(
      InvalidColumnException,
    );
    expect(() => assertColumn(qb, 'raw', 'item_name')).toThrow(
      InvalidColumnException,
    );
  });

  it('reads view columns with the view name as a parameter', async () => {
    const query = jest.fn().mockResolvedValue([{ attname: 'asset_title' }]);
    const columns = await getRelationColumns({ query }, 'org1.v_view');
    expect([...columns]).toEqual(['asset_title']);
    expect(query.mock.calls[0][0]).toContain('to_regclass($1)');
    expect(query.mock.calls[0][1]).toEqual(['org1.v_view']);
  });
});
