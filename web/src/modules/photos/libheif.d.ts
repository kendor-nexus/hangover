/** The part of libheif-js that the app uses (the package ships types of the low-level API only). */
declare module 'libheif-js/libheif-wasm/libheif-bundle.mjs' {
  type HeifImage = {
    get_width(): number;
    get_height(): number;
    display(target: ImageData, done: (shown: ImageData | null) => void): void;
  };
  type Libheif = { HeifDecoder: new () => { decode(file: Uint8Array): HeifImage[] } };
  const factory: () => Promise<Libheif>;
  export default factory;
}
