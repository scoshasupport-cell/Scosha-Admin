import Link from "next/link"

export default function NotFound() {
  return (
    <main className="store-container py-16 text-center space-y-4">
      <p className="text-xs font-bold uppercase tracking-[0.2em] text-muted">404</p>
      <h1 className="text-2xl font-bold">Page not found</h1>
      <p className="text-sm text-muted">That link is broken or the page was removed.</p>
      <Link href="/shop" className="btn-primary inline-block px-6 py-3 text-xs">
        Continue shopping
      </Link>
    </main>
  )
}
