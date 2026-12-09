import React, { useState, useEffect } from "react";
import Select from "react-select";
import { useProducts } from "@/hooks/useInventory";
import { useDebounce } from "@/hooks/useDebounce";
import { globalSelectStyles } from "@/lib/react-select";

interface ProductSelectorProps {
  value: number;
  onChange: (productId: number, product?: any) => void;
  error?: string;
  onlyAvailable?: boolean;
  allowedProductIds?: number[];
  /** Show products in stock at the active warehouse first, with a stock badge */
  prioritizeStocked?: boolean;
}

export function ProductSelector({
  value,
  onChange,
  error,
  onlyAvailable,
  allowedProductIds,
  prioritizeStocked,
}: ProductSelectorProps) {
  const [inputValue, setInputValue] = useState("");
  const debouncedSearch = useDebounce(inputValue, 300);

  const { products, isLoading } = useProducts({
    search: debouncedSearch || undefined,
    selectedId: value || undefined,
    onlyAvailable,
    prioritizeStocked,
  });
  const [selectedProduct, setSelectedProduct] = useState<any>(null);

  // Cache selected product details to ensure it stays in options list even when search changes
  useEffect(() => {
    if (value && products && products.length > 0) {
      const found = products.find((p: any) => p.id === value);
      if (found) {
        setSelectedProduct(found);
      }
    }
  }, [value, products]);

  // Combine cached product and search results
  const optionsMap = new Map();

  if (selectedProduct) {
    if (!allowedProductIds || allowedProductIds.includes(selectedProduct.id)) {
      optionsMap.set(selectedProduct.id, {
        value: selectedProduct.id,
        label: `[${selectedProduct.sku}] ${selectedProduct.name} (${selectedProduct.uom || "Unit"})`,
        product: selectedProduct,
      });
    }
  }

  (products || []).forEach((p: any) => {
    if (!allowedProductIds || allowedProductIds.includes(p.id)) {
      optionsMap.set(p.id, {
        value: p.id,
        label: `${p.name} (${p.uom || "Unit"})`,
        product: p,
      });
    }
  });

  const options = Array.from(optionsMap.values());
  const selectedOption = options.find((opt) => opt.value === value) || null;


  return (
    <div className="w-full">
      <Select
        value={selectedOption}
        onInputChange={(val) => setInputValue(val)}
        onChange={(opt: any) => {
          setSelectedProduct(opt ? opt.product : null);
          onChange(opt ? opt.value : 0, opt ? opt.product : null);
        }}
        options={options}
        isLoading={isLoading}
        placeholder="Ketik SKU atau nama barang..."
        isClearable
        isSearchable
        noOptionsMessage={() =>
          isLoading ? "Memuat..." : "Produk tidak ditemukan"
        }
        className="text-sm"
        classNamePrefix="react-select"
        styles={{
          ...globalSelectStyles,
          // Long product names: wrap instead of cutting off with an ellipsis
          singleValue: (base, props) => ({
            ...(globalSelectStyles.singleValue?.(base, props) ?? base),
            whiteSpace: "normal",
            overflow: "visible",
            textOverflow: "clip",
          }),
        }}
        formatOptionLabel={(opt: any, { context }) =>
          prioritizeStocked &&
          context === "menu" &&
          opt.product?.stockInWarehouse > 0 ? (
            <div className="flex items-start justify-between gap-2">
              <span className="min-w-0 whitespace-normal break-words">
                {opt.label}
              </span>
              <span className="mt-0.5 shrink-0 whitespace-nowrap rounded bg-emerald-50 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-700">
                Stok:{" "}
                {Number(opt.product.stockInWarehouse).toLocaleString("id-ID")}
              </span>
            </div>
          ) : (
            opt.label
          )
        }
      />
      {error && <p className="text-xs text-red-500 mt-1">{error}</p>}
    </div>
  );
}
