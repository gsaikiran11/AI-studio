declare module 'shpjs' {
  const shp: (buffer: ArrayBuffer | Uint8Array | string) => Promise<unknown>;
  export default shp;
}
