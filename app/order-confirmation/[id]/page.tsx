"use client"

import Link from "next/link"
import { useParams } from "next/navigation"
import { useEffect, useRef, useState } from "react"
import { api } from "@/lib/api"
import { useAuth } from "@/lib/auth"
import type { ApiOrder } from "@/lib/shop-api"
import { trackPurchase } from "@/lib/meta-pixel"

export default function OrderConfirmationPage() {
  const params = useParams<{ id: string }>()
  const id = params?.id
  const { refreshUser } = useAuth()
  const [order, setOrder] = useState<ApiOrder | null>(null)
  const [vipPending, setVipPending] = useState(false)
  const purchaseTracked = useRef(false)

  useEffect(() => {
    setVipPending(sessionStorage.getItem("scosha_vip_unlocked") === "1")
  }, [])

  useEffect(() => {
    if (!id) return
    ;(async () => {
      try {
        const res = await api.get<ApiOrder>(`/orders/${encodeURIComponent(id)}`)
        setOrder(res.data)
        await refreshUser()
      } catch {
        setOrder(null)
      }
    })()
  }, [id, refreshUser])

  useEffect(() => {
    if (!order || purchaseTracked.current) return
    const orderKey = String(order.id ?? order._id ?? order.orderNumber ?? id ?? "")
    if (!orderKey) return
    const storageKey = `meta_purchase_${orderKey}`
    try {
      if (sessionStorage.getItem(storageKey) === "1") {
        purchaseTracked.current = true
        return
      }
      sessionStorage.setItem(storageKey, "1")
    } catch {
      /* ignore */
    }
    purchaseTracked.current = true
    const items = Array.isArray(order.items) ? order.items : []
    trackPurchase({
      productIds: items.map((item) => item.productId),
      value: Number(order.total) || 0,
      currency: "USD",
      orderId: orderKey,
      numItems: items.reduce((s, item) => s + (Number(item.quantity) || 0), 0),
    })
  }, [order, id])

  return (
    <main className="store-container py-16 text-center space-y-4">
      <h1 className="text-[28px] font-bold">Thank you</h1>
      <p className="text-sm text-muted">
        Your Cash on Delivery order
        {order?.orderNumber ? (
          <>
            {" "}
            <strong className="text-primary-text">{order.orderNumber}</strong>
          </>
        ) : null}{" "}
        is confirmed.
      </p>
      {order && (
        <p className="text-sm">
          Total: <strong>${Number(order.total).toFixed(2)}</strong>
        </p>
      )}
      {vipPending && (
        <p className="mx-auto max-w-md rounded-2xl border border-[#7A1F2B]/20 bg-[#7A1F2B]/5 px-4 py-3 text-sm text-[#5C1520]">
          You unlocked <strong>VIP</strong> — check the congratulations message for your benefits.
        </p>
      )}
      <div className="flex justify-center gap-3 pt-4">
        <Link href="/orders" className="btn-primary px-6 py-3 text-xs">
          View orders
        </Link>
        <Link href="/shop" className="btn-secondary px-6 py-3 text-xs">
          Continue shopping
        </Link>
      </div>
    </main>
  )
}
