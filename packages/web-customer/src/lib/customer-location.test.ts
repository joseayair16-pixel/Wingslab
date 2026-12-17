import {
  customerLocationFromCoordinates,
  isFallbackMapCoordinates,
  parseCustomerCoordinates,
  parseCustomerLocation,
  readCustomerLocation,
  writeCustomerLocation,
} from './customer-location';

function memoryStorage(initial: Record<string, string> = {}) {
  const data = new Map(Object.entries(initial));
  return {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => { data.set(key, value); },
  };
}

describe('customer location', () => {
  it('rejects the map fallback coordinates (Zócalo) and invalid values', () => {
    expect(isFallbackMapCoordinates(19.4326, -99.1332)).toBe(true);
    expect(customerLocationFromCoordinates('19.4326', '-99.1332')).toBeNull();
    expect(customerLocationFromCoordinates(19.43261, -99.13319)).toBeNull();
    expect(parseCustomerCoordinates(0, 0)).toBeNull();
    expect(parseCustomerCoordinates('', '')).toBeNull();
    expect(parseCustomerCoordinates(91, 0)).toBeNull();
    expect(parseCustomerCoordinates(0, 181)).toBeNull();
  });

  it('accepts real coordinates near the restaurant', () => {
    expect(parseCustomerCoordinates('19.6905', '-101.2003')).toEqual({
      latitude: 19.6905,
      longitude: -101.2003,
    });
  });

  it('parses stored locations and discards legacy placeholders', () => {
    expect(parseCustomerLocation('{not-json')).toBeNull();
    expect(parseCustomerLocation(JSON.stringify({ latitude: 19.4326, longitude: -99.1332 }))).toBeNull();
    expect(parseCustomerLocation(JSON.stringify({
      latitude: 19.6904663,
      longitude: -101.2002587,
      accuracy: 12,
      address: 'Morelia',
      ts: 123,
    }))).toEqual({
      latitude: 19.6904663,
      longitude: -101.2002587,
      accuracy: 12,
      address: 'Morelia',
      ts: 123,
    });
  });

  it('reads and writes userLocation through storage', () => {
    const storage = memoryStorage();
    expect(readCustomerLocation(storage)).toBeNull();

    writeCustomerLocation(storage, { latitude: 19.6905, longitude: -101.2003, address: 'Ubicación actual' });
    expect(readCustomerLocation(storage)).toEqual({
      latitude: 19.6905,
      longitude: -101.2003,
      address: 'Ubicación actual',
    });

    const broken = {
      getItem: () => { throw new Error('blocked'); },
      setItem: () => { throw new Error('blocked'); },
    };
    expect(readCustomerLocation(broken)).toBeNull();
    expect(() => writeCustomerLocation(broken, { latitude: 19.69, longitude: -101.2 })).not.toThrow();
  });
});
