interface FuelBrand {
  header: string;
  foreground: string;
}

const BRANDS: Readonly<Record<string, FuelBrand>> = {
  lukoil: {
    header: '#e63940',
    foreground: '#ffffff',
  },
  rosneft: {
    header: '#ffcc00',
    foreground: '#171b20',
  },
  tatneft: {
    header: '#ffffff',
    foreground: '#009b76',
  },
};

const DEFAULT_BRAND: FuelBrand = {
  header: '#46515e',
  foreground: '#ffffff',
};

export const fuelBrand = (network: string): FuelBrand => BRANDS[network] ?? DEFAULT_BRAND;
