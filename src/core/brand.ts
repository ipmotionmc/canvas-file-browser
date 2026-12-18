// Display names only. The npm name, profile directory and file formats stay stable.
export const PRODUCT_NAME = '唐伯虎'
export const PRODUCT_NAME_EN = 'Bohu'

export function brandedTitle(title: string) {
  return title + ' · ' + PRODUCT_NAME
}
