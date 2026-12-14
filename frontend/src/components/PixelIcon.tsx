"use client";

import React from "react";
import { PIXEL_ICON_PATHS, PixelIconName } from "./pixelIconPaths";

export type { PixelIconName };

interface PixelIconProps {
  name: PixelIconName;
  className?: string;
}

export default function PixelIcon({
  name,
  className = "h-4 w-4",
}: PixelIconProps) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={`inline-block shrink-0 ${className}`}
      shapeRendering="crispEdges"
      aria-hidden="true"
      dangerouslySetInnerHTML={{ __html: PIXEL_ICON_PATHS[name] }}
    />
  );
}
