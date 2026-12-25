import { fireEvent, render } from '@testing-library/react'
import { DestinationPhoto, photoSlug } from './destinations'

describe('destination photos', () => {
  it('maps a city to its photo, a shared photo, or the road-trip picture', () => {
    expect([photoSlug('Jaipur'), photoSlug('Munnar'), photoSlug('Nowhere'), photoSlug(null)]).toEqual(['jaipur', 'kerala', 'roadtrip', 'roadtrip'])
  })

  it('points at the .jpg under the app base, and drops the image when the file is missing so the solid colour shows', () => {
    const { container } = render(<DestinationPhoto city="Goa">Goa</DestinationPhoto>)
    const img = container.querySelector('img')!
    expect(img).toHaveAttribute('src', `${import.meta.env.BASE_URL}images/goa.jpg`)
    expect(img).toHaveAttribute('alt', '')
    fireEvent.error(img)
    expect(container.querySelector('img')).toBeNull()
    expect(container).toHaveTextContent('Goa')
  })
})
