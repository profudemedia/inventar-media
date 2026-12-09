// Shrink a phone photo before upload: at most 1600 px on the long side, JPEG.
// A 4 MB camera photo becomes roughly 200–400 KB, which uploads fast on
// school Wi-Fi and stays far under the bucket's 5 MB limit.
const MAX_SIDE = 1600;

export async function compressPhoto(file) {
  // imageOrientation 'from-image' applies the EXIF rotation, so portrait
  // photos don't come out sideways.
  const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
  const scale = Math.min(1, MAX_SIDE / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  canvas.getContext('2d').drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close?.();
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('compress failed'))), 'image/jpeg', 0.8);
  });
}
