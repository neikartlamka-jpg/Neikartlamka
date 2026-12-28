"use client";

import NextLink from "next/link";
import type { ComponentProps } from "react";
import { useDataSaver } from "@toumun/i18n/react";

/** next/link that stops prefetching pages while data saver is on. Use this instead of next/link. */
export default function Link({ prefetch, ...props }: ComponentProps<typeof NextLink>) {
  const saver = useDataSaver();
  return <NextLink {...props} prefetch={saver ? false : prefetch} />;
}
