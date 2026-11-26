import React, { cache } from 'react';
import type { Metadata } from 'next';
import { headers } from 'next/headers';
import { notFound } from 'next/navigation';
import {
  buildStorefrontAuthRequestFromHeaders,
  resolveStorefrontRouteAccess,
  StorefrontUnavailableError,
  type StorefrontRouteAccessResult,
} from '@/lib/storefront-server';

export const dynamic = 'force-dynamic';

const getCachedStorefrontRouteAccess = cache(
  async (slug: string): Promise<StorefrontRouteAccessResult> => {
    return resolveStorefrontRouteAccess(slug, {
      getRequest: async () =>
        buildStorefrontAuthRequestFromHeaders(await headers()),
    });
  }
);

export async function generateMetadata({
  params,
}: {
  params: Promise<{ slug: string }>;
}): Promise<Metadata> {
  const { slug } = await params;
  const access = await getCachedStorefrontRouteAccess(slug);

  if (access.status === 'unavailable') {
    return {
      title: 'Tạm thời không khả dụng | Qlaok',
      description: 'Thực đơn điện tử đa ngôn ngữ & trang thông tin cửa hàng Qlaok.',
    };
  }

  if (access.status !== 'found') {
    return {
      title: 'Không tìm thấy cửa hàng | Qlaok',
      description: 'Thực đơn điện tử đa ngôn ngữ & trang thông tin cửa hàng Qlaok.',
    };
  }

  const { shop } = access;
  const title = `${shop.name} | Menu Đa Ngôn Ngữ Qlaok`;
  const description =
    shop.tagline_i18n.vi ||
    shop.description_i18n.vi ||
    'Quét mã QR xem menu đa ngôn ngữ & thông tin cửa hàng';

  return {
    title,
    description,
    openGraph: {
      title,
      description,
      images: shop.cover_urls?.[0] ? [shop.cover_urls[0]] : [],
    },
  };
}

export default async function StorefrontLayout({
  params,
  children,
}: {
  params: Promise<{ slug: string }>;
  children: React.ReactNode;
}) {
  const { slug } = await params;
  const access = await getCachedStorefrontRouteAccess(slug);

  if (access.status === 'not_found') {
    notFound();
  }

  if (access.status === 'unavailable') {
    throw new StorefrontUnavailableError();
  }

  return <>{children}</>;
}
