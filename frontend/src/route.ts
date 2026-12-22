import { useEffect, useState } from 'react'

export interface Route {
  page: string
  id: string
  params: Record<string, string>
}

function parse(): Route {
  const [path = '', query = ''] = window.location.hash.replace(/^#\/?/, '').split('?')
  const [page = '', id = ''] = path.split('/')
  return { page: page || 'overview', id, params: Object.fromEntries(new URLSearchParams(query)) }
}

export function useRoute(): Route {
  const [route, setRoute] = useState(parse)
  useEffect(() => {
    const update = () => setRoute(parse())
    window.addEventListener('hashchange', update)
    return () => window.removeEventListener('hashchange', update)
  }, [])
  return route
}

export function link(page: string, id = '', params: Record<string, string | undefined> = {}): string {
  const query = new URLSearchParams()
  for (const [key, value] of Object.entries(params)) {
    if (value) query.set(key, value)
  }
  const suffix = query.toString()
  return `#/${page}${id ? `/${id}` : ''}${suffix ? `?${suffix}` : ''}`
}

export interface Scope {
  service: string
  window: string
}

export interface PageProps {
  route: Route
  scope: Scope
}
