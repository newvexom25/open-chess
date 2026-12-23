/** Reads a user-selected portrait for local bot and clone profiles. */
export async function readAvatarImage(file: File): Promise<string> {
  if (!file.type.startsWith('image/')) throw new Error('Choose an image file.')
  if (file.size > 750 * 1024) throw new Error('Images must be 750 KB or smaller.')
  return await new Promise<string>((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => {
      const value = String(reader.result ?? '')
      if (!value.startsWith('data:image/')) reject(new Error('Invalid image file.'))
      else resolve(value)
    }
    reader.onerror = () => reject(reader.error ?? new Error('Could not read image.'))
    reader.readAsDataURL(file)
  })
}
