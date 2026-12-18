
"use client";

import { useEffect, useState } from "react";
import Image from "next/image";
import QRCode from "qrcode";

export function GatePassQr({ value }: { value: string }) {
  // Result is stored with the value it was generated for, so a new value shows "Generating" without
  // resetting state inside the effect.
  const [generated, setGenerated] = useState<{ value: string; src: string; error: string } | null>(null);
  const current = generated?.value === value ? generated : null;
  const src = current?.src ?? "";
  const error = current?.error ?? "";

  useEffect(() => {
    let active = true;

    QRCode.toDataURL(value, {
      errorCorrectionLevel: "M",
      margin: 2,
      width: 240,
      color: {
        dark: "#111827",
        light: "#ffffff",
      },
    })
      .then((url) => {
        if (active) {
          setGenerated({ value, src: url, error: "" });
        }
      })
      .catch(() => {
        if (active) {
          setGenerated({ value, src: "", error: "QR code could not be generated." });
        }
      });

    return () => {
      active = false;
    };
  }, [value]);

  if (error) {
    return (
      <p role="alert" className="mt-3 text-sm text-red-700">
        {error}
      </p>
    );
  }

  if (!src) {
    return (
      <p className="mt-3 text-sm text-gray-500">
        Generating QR code...
      </p>
    );
  }

  return (
    <div className="mt-4">
      <Image
        src={src}
        alt="Gate pass QR code"
        width={192}
        height={192}
        unoptimized
        className="rounded-lg border border-emerald-200 bg-white p-2"
      />
    </div>
  );
}
