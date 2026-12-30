import { useEffect, useId, useState } from 'react'
import { api, type City } from './api'

interface Props {
  id: string
  value: City | null
  onChange: (city: City | null) => void
  describedBy?: string
  invalid?: boolean
}

/** Text box that suggests cities from GET /cities?q= and only accepts a city picked from the list. */
export default function CityPicker({ id, value, onChange, describedBy, invalid }: Props) {
  const listId = useId()
  const [text, setText] = useState(value ? `${value.name}, ${value.state}` : '')
  const [results, setResults] = useState<City[]>([])
  const [open, setOpen] = useState(false)
  const [noMatch, setNoMatch] = useState(false)
  const [active, setActive] = useState(0)

  useEffect(() => {
    const query = text.trim()
    if (value || query.length < 2) return
    let stale = false
    const timer = setTimeout(() => {
      api<City[]>(`/cities?q=${encodeURIComponent(query)}`)
        .then((cities) => {
          if (stale) return
          setResults(cities)
          setNoMatch(cities.length === 0)
          setActive(0)
          setOpen(true)
        })
        .catch(() => !stale && setResults([]))
    }, 250)
    return () => {
      stale = true
      clearTimeout(timer)
    }
  }, [text, value])

  function pick(city: City) {
    onChange(city)
    setText(`${city.name}, ${city.state}`)
    setOpen(false)
  }

  function onKeyDown(event: React.KeyboardEvent) {
    if (!open || results.length === 0) return
    if (event.key === 'ArrowDown') setActive((active + 1) % results.length)
    else if (event.key === 'ArrowUp') setActive((active - 1 + results.length) % results.length)
    else if (event.key === 'Enter') pick(results[active])
    else if (event.key === 'Escape') setOpen(false)
    else return
    event.preventDefault()
  }

  return (
    <div className="relative">
      <input
        id={id}
        className="field"
        role="combobox"
        aria-expanded={open && results.length > 0}
        aria-controls={listId}
        aria-autocomplete="list"
        aria-activedescendant={open && results.length > 0 ? `${listId}-${active}` : undefined}
        aria-describedby={describedBy}
        aria-invalid={invalid || undefined}
        autoComplete="off"
        value={text}
        onChange={(e) => {
          setText(e.target.value)
          onChange(null) // typing again means the earlier pick no longer applies
          setNoMatch(false)
          if (e.target.value.trim().length < 2) {
            setResults([])
            setOpen(false)
          }
        }}
        onKeyDown={onKeyDown}
        onBlur={() => setOpen(false)}
      />
      <ul
        id={listId}
        role="listbox"
        aria-label="Matching cities"
        hidden={!open || results.length === 0}
        className="absolute z-10 mt-1 max-h-60 w-full overflow-auto rounded-2xl bg-surface shadow-card ring-1 ring-line-strong"
      >
        {results.map((city, index) => (
          <li
            key={city.id}
            id={`${listId}-${index}`}
            role="option"
            aria-selected={index === active}
            // mousedown fires before the input's blur, which would close the list first
            onMouseDown={(e) => { e.preventDefault(); pick(city) }}
            className={`flex min-h-12 cursor-pointer items-center px-4 ${index === active ? 'bg-primary-soft' : ''}`}
          >
            {city.name}, {city.state}
          </li>
        ))}
      </ul>
      {noMatch && !value && <p className="hint">No cities found. Check the spelling.</p>}
    </div>
  )
}

/** Looks up the city called `name` (any letter case) through GET /cities?q=. Gives null until it is found, and when no city has that name. */
export function useCityByName(name: string | null): City | null {
  const [found, setFound] = useState<City | null>(null)
  useEffect(() => {
    if (!name) return
    let stale = false
    api<City[]>(`/cities?q=${encodeURIComponent(name)}`)
      .then((cities) => {
        const city = cities.find((c) => c.name.toLowerCase() === name.toLowerCase())
        if (city && !stale) setFound(city)
      })
      .catch(() => {}) // the page still works: the person picks the city by hand
    return () => {
      stale = true
    }
  }, [name])
  return name && found?.name.toLowerCase() === name.toLowerCase() ? found : null
}
