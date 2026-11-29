# ruff: noqa: E501
"""Official F1 circuit specifications, SVG track outlines, and accent colors.

Keyed by Jolpica-F1 ``circuitId`` (and mapped from common OpenF1 short names)
so the Next-Race hero adapts dynamically to any upcoming Grand Prix.
"""

from __future__ import annotations

from typing import Any

CIRCUIT_SPECS: dict[str, dict[str, Any]] = {
    "albert_park": {
        "short_name": "Melbourne",
        "country": "Australia",
        "laps": 58,
        "lap_length_km": 5.278,
        "race_distance_km": 306.124,
        "corners": 14,
        "overtake_zones": "T1, T3, T9-T11 Straight",
        "lap_record": "1:19.813 (C. Leclerc, 2024)",
        "accent": "#00843D",
        "svg_path": "M 75 185 L 145 170 L 210 135 L 285 110 L 340 130 L 325 175 L 250 185 L 195 215 L 115 220 L 65 205 Z",
    },
    "shanghai": {
        "short_name": "Shanghai",
        "country": "China",
        "laps": 56,
        "lap_length_km": 5.451,
        "race_distance_km": 305.066,
        "corners": 16,
        "overtake_zones": "T1-T3 Snail, T14 Back Straight",
        "lap_record": "1:32.238 (M. Schumacher, 2004)",
        "accent": "#DE2910",
        "svg_path": "M 65 175 C 95 110, 145 95, 165 135 C 175 155, 140 165, 155 185 L 245 160 L 335 70 L 350 95 L 295 190 L 210 210 L 110 215 Z",
    },
    "suzuka": {
        "short_name": "Suzuka",
        "country": "Japan",
        "laps": 53,
        "lap_length_km": 5.807,
        "race_distance_km": 307.471,
        "corners": 18,
        "overtake_zones": "T1, T16 Casio Triangle",
        "lap_record": "1:30.983 (L. Hamilton, 2019)",
        "accent": "#BC002D",
        "svg_path": "M 85 185 L 155 155 C 185 125, 225 150, 245 115 L 315 80 L 345 115 L 275 165 L 220 140 L 175 195 L 95 215 Z",
    },
    "bahrain": {
        "short_name": "Sakhir",
        "country": "Bahrain",
        "laps": 57,
        "lap_length_km": 5.412,
        "race_distance_km": 308.238,
        "corners": 15,
        "overtake_zones": "T1, T4, T11, T14",
        "lap_record": "1:31.447 (P. de la Rosa, 2005)",
        "accent": "#CE1126",
        "svg_path": "M 70 190 L 220 190 L 250 130 L 320 95 L 340 135 L 280 155 L 255 215 L 160 220 L 95 215 Z",
    },
    "jeddah": {
        "short_name": "Jeddah",
        "country": "Saudi Arabia",
        "laps": 50,
        "lap_length_km": 6.174,
        "race_distance_km": 308.450,
        "corners": 27,
        "overtake_zones": "T1, T22, T27 Final Hairpin",
        "lap_record": "1:30.734 (L. Hamilton, 2021)",
        "accent": "#006C35",
        "svg_path": "M 60 205 L 145 165 L 235 120 L 335 70 L 345 85 L 260 145 L 175 195 L 85 225 Z",
    },
    "miami": {
        "short_name": "Miami",
        "country": "United States",
        "laps": 57,
        "lap_length_km": 5.412,
        "race_distance_km": 308.326,
        "corners": 19,
        "overtake_zones": "T1, T11, T17 Back Straight",
        "lap_record": "1:29.708 (M. Verstappen, 2023)",
        "accent": "#00A3E0",
        "svg_path": "M 70 185 L 170 185 L 205 130 L 295 115 L 340 155 L 315 200 L 225 215 L 120 215 Z",
    },
    "imola": {
        "short_name": "Imola",
        "country": "Italy",
        "laps": 63,
        "lap_length_km": 4.909,
        "race_distance_km": 309.049,
        "corners": 19,
        "overtake_zones": "T2 Tamburello, T7 Tosa",
        "lap_record": "1:15.484 (L. Hamilton, 2020)",
        "accent": "#009246",
        "svg_path": "M 65 170 L 160 145 L 235 110 L 325 125 L 340 170 L 265 195 L 180 205 L 90 195 Z",
    },
    "monaco": {
        "short_name": "Monaco",
        "country": "Monaco",
        "laps": 78,
        "lap_length_km": 3.337,
        "race_distance_km": 260.286,
        "corners": 19,
        "overtake_zones": "T1 Sainte Devote, T10 Nouvelle Chicane",
        "lap_record": "1:12.909 (L. Hamilton, 2021)",
        "accent": "#CE1126",
        "svg_path": "M 80 195 L 115 125 L 185 85 L 265 100 L 330 140 L 310 185 L 220 175 L 165 210 Z",
    },
    "catalunya": {
        "short_name": "Barcelona",
        "country": "Spain",
        "laps": 66,
        "lap_length_km": 4.657,
        "race_distance_km": 307.236,
        "corners": 14,
        "overtake_zones": "T1 Main Straight, T10 La Caixa",
        "lap_record": "1:16.330 (M. Verstappen, 2023)",
        "accent": "#AA151B",
        "svg_path": "M 75 180 L 210 180 L 245 115 L 320 105 L 340 160 L 280 205 L 155 210 L 85 200 Z",
    },
    "villeneuve": {
        "short_name": "Montreal",
        "country": "Canada",
        "laps": 70,
        "lap_length_km": 4.361,
        "race_distance_km": 305.270,
        "corners": 14,
        "overtake_zones": "T1, T10 Hairpin, T13 Wall of Champions",
        "lap_record": "1:13.078 (V. Bottas, 2019)",
        "accent": "#D80621",
        "svg_path": "M 65 165 L 165 135 L 285 110 L 340 135 L 315 175 L 215 185 L 105 205 Z",
    },
    "red_bull_ring": {
        "short_name": "Spielberg",
        "country": "Austria",
        "laps": 71,
        "lap_length_km": 4.318,
        "race_distance_km": 306.452,
        "corners": 10,
        "overtake_zones": "T1, T3 Remus, T4 Rauch",
        "lap_record": "1:05.619 (C. Sainz, 2020)",
        "accent": "#ED2939",
        "svg_path": "M 80 190 L 185 145 L 265 95 L 335 120 L 310 175 L 215 195 L 135 215 Z",
    },
    "silverstone": {
        "short_name": "Silverstone",
        "country": "United Kingdom",
        "laps": 52,
        "lap_length_km": 5.891,
        "race_distance_km": 306.198,
        "corners": 18,
        "overtake_zones": "T3 Village, T6 Brooklands, T15 Stowe",
        "lap_record": "1:27.097 (M. Verstappen, 2020)",
        "accent": "#012169",
        "svg_path": "M 85 190 L 145 120 L 235 90 L 325 110 L 335 175 L 265 210 L 175 215 L 115 210 Z",
    },
    "hungaroring": {
        "short_name": "Budapest",
        "country": "Hungary",
        "laps": 70,
        "lap_length_km": 4.381,
        "race_distance_km": 306.630,
        "corners": 14,
        "overtake_zones": "T1 Main Straight, T2",
        "lap_record": "1:16.627 (L. Hamilton, 2020)",
        "accent": "#436F4D",
        "svg_path": "M 80 185 L 195 175 L 245 110 L 325 120 L 315 175 L 235 205 L 140 215 Z",
    },
    "spa": {
        "short_name": "Spa-Francorchamps",
        "country": "Belgium",
        "laps": 44,
        "lap_length_km": 7.004,
        "race_distance_km": 308.052,
        "corners": 19,
        "overtake_zones": "T5 Les Combes, T18 Bus Stop",
        "lap_record": "1:44.701 (S. Perez, 2024)",
        "accent": "#FDDA24",
        "svg_path": "M 70 190 L 125 110 L 235 80 L 335 115 L 320 175 L 230 195 L 155 215 Z",
    },
    "zandvoort": {
        "short_name": "Zandvoort",
        "country": "Netherlands",
        "laps": 72,
        "lap_length_km": 4.259,
        "race_distance_km": 306.587,
        "corners": 14,
        "overtake_zones": "T1 Tarzan, T11",
        "lap_record": "1:11.097 (L. Hamilton, 2021)",
        "accent": "#FF6B00",
        "svg_path": "M 85 185 L 155 115 L 265 95 L 330 140 L 295 195 L 195 210 L 115 210 Z",
    },
    "monza": {
        "short_name": "Monza",
        "country": "Italy",
        "laps": 53,
        "lap_length_km": 5.793,
        "race_distance_km": 306.720,
        "corners": 11,
        "overtake_zones": "T1 Prima Variante, T4 Roggia, T8 Ascari",
        "lap_record": "1:21.046 (R. Barrichello, 2004)",
        "accent": "#DC0000",
        "svg_path": "M 70 195 L 245 195 L 290 120 L 335 85 L 320 165 L 245 215 L 95 215 Z",
    },
    "baku": {
        "short_name": "Baku",
        "country": "Azerbaijan",
        "laps": 51,
        "lap_length_km": 6.003,
        "race_distance_km": 306.049,
        "corners": 20,
        "overtake_zones": "T1 Main Straight, T3",
        "lap_record": "1:43.009 (C. Leclerc, 2019)",
        "accent": "#00B5E2",
        "svg_path": "M 65 195 L 245 195 L 285 155 L 335 120 L 305 85 L 220 115 L 145 155 L 85 180 Z",
    },
    "marina_bay": {
        "short_name": "Singapore",
        "country": "Singapore",
        "laps": 62,
        "lap_length_km": 4.940,
        "race_distance_km": 306.143,
        "corners": 19,
        "overtake_zones": "T1, T7 Memorial, T14 Esplanade",
        "lap_record": "1:34.486 (D. Ricciardo, 2024)",
        "accent": "#EF3340",
        "svg_path": "M 75 175 L 175 135 L 275 110 L 335 145 L 300 200 L 200 215 L 105 205 Z",
    },
    "americas": {
        "short_name": "Austin",
        "country": "United States",
        "laps": 56,
        "lap_length_km": 5.513,
        "race_distance_km": 308.405,
        "corners": 20,
        "overtake_zones": "T1 Big Red, T12 Back Straight",
        "lap_record": "1:36.169 (C. Leclerc, 2019)",
        "accent": "#E10600",
        "svg_path": "M 70 195 L 145 110 L 210 135 L 275 95 L 340 120 L 315 185 L 225 210 L 125 215 Z",
    },
    "rodriguez": {
        "short_name": "Mexico City",
        "country": "Mexico",
        "laps": 71,
        "lap_length_km": 4.304,
        "race_distance_km": 305.354,
        "corners": 17,
        "overtake_zones": "T1 Main Straight, T4",
        "lap_record": "1:17.774 (V. Bottas, 2021)",
        "accent": "#006847",
        "svg_path": "M 70 190 L 245 190 L 315 140 L 335 100 L 265 115 L 195 160 L 110 210 Z",
    },
    "interlagos": {
        "short_name": "São Paulo",
        "country": "Brazil",
        "laps": 71,
        "lap_length_km": 4.309,
        "race_distance_km": 305.879,
        "corners": 15,
        "overtake_zones": "T1 Senna S, T4 Descida do Lago",
        "lap_record": "1:10.540 (V. Bottas, 2018)",
        "accent": "#009C3B",
        "svg_path": "M 75 180 L 175 115 L 285 95 L 335 140 L 290 195 L 195 185 L 125 215 Z",
    },
    "vegas": {
        "short_name": "Las Vegas",
        "country": "United States",
        "laps": 50,
        "lap_length_km": 6.201,
        "race_distance_km": 309.958,
        "corners": 17,
        "overtake_zones": "T1, T14 Las Vegas Strip",
        "lap_record": "1:34.876 (L. Norris, 2024)",
        "accent": "#E10600",
        "svg_path": "M 70 185 L 160 155 L 295 110 L 340 135 L 310 195 L 185 215 L 95 210 Z",
    },
    "losail": {
        "short_name": "Lusail",
        "full_name": "Lusail International Circuit",
        "location_detail": "Lusail, Al Daayen, Qatar",
        "country": "Qatar",
        "laps": 57,
        "lap_length_km": 5.419,
        "lap_length_mi": 3.367,
        "main_straight_km": 1.068,
        "race_distance_km": 308.611,
        "corners": 16,
        "overtake_zones": "T1 Main Straight (1.068 km)",
        "lap_record": "1:22.384 (Lando Norris, 2024)",
        "qualifying_record": "1:19.387 (Oscar Piastri, 2025)",
        "accent": "#8A1538",
        "start_finish": {"x": 391.8, "y": 695.0},
        "svg_path": "M 391.8 695.0 L 379.0 660.0 L 361.0 610.0 L 344.2 563.8 L 323.2 506.9 L 307.2 463.1 L 291.5 422.3 L 279.2 386.2 L 273.8 353.8 L 279.5 333.5 L 296.8 321.9 L 314.8 331.5 L 333.0 350.0 L 353.2 370.0 L 369.2 378.5 L 386.0 365.4 L 391.2 340.4 L 391.0 306.5 L 391.0 268.1 L 402.5 228.5 L 418.2 200.4 L 435.2 171.5 L 451.5 143.8 L 473.2 106.9 L 490.0 92.3 L 510.0 101.2 L 524.8 121.9 L 533.5 144.6 L 533.8 168.1 L 522.8 189.6 L 508.8 210.0 L 492.2 236.9 L 479.8 262.3 L 478.2 282.3 L 485.8 289.6 L 494.0 288.8 L 508.5 280.8 L 526.2 269.6 L 541.5 258.8 L 567.8 240.8 L 585.8 230.4 L 601.2 231.9 L 611.5 244.2 L 615.8 261.2 L 613.8 278.8 L 604.2 295.8 L 586.8 328.8 L 576.5 360.8 L 570.8 388.8 L 555.2 415.0 L 530.0 425.4 L 505.8 432.7 L 496.2 445.0 L 493.2 463.8 L 499.8 482.7 L 515.8 506.2 L 533.2 522.7 L 557.8 536.5 L 586.5 541.2 L 616.0 538.1 L 640.5 533.5 L 668.8 527.7 L 694.0 536.2 L 713.8 570.4 L 723.0 598.8 L 722.0 645.8 L 706.0 684.2 L 691.2 712.3 L 662.2 716.5 L 634.8 706.9 L 612.2 699.6 L 583.8 693.8 L 556.0 729.2 L 545.8 762.3 L 535.0 797.7 L 522.8 835.8 L 509.0 875.8 L 498.2 898.8 L 484.0 907.7 L 471.8 903.5 L 459.0 883.5 L 444.0 840.4 L 426.8 792.7 L 416.8 765.0 L 403.8 728.5 Z",
    },
    "yas_marina": {
        "short_name": "Abu Dhabi",
        "country": "UAE",
        "laps": 58,
        "lap_length_km": 5.281,
        "race_distance_km": 306.183,
        "corners": 16,
        "overtake_zones": "T6 Hairpin, T9 Chicane",
        "lap_record": "1:25.637 (K. Magnussen, 2024)",
        "accent": "#00A3E0",
        "svg_path": "M 75 185 L 175 155 L 235 95 L 325 105 L 340 155 L 285 185 L 230 215 L 115 210 Z",
    },
}


def scale_svg_path_to_1000(svg_path: str) -> str:
    """Scale legacy 400x260 canonical SVG path tokens to 1000x1000 viewBox."""
    tokens = svg_path.split()
    out: list[str] = []
    coord_idx = 0
    for tok in tokens:
        if tok in {"M", "L", "C", "Z"}:
            out.append(tok)
            coord_idx = 0
            continue
        clean = tok.rstrip(",")
        try:
            val = float(clean)
            if coord_idx % 2 == 0:
                scaled = val * 2.5
            else:
                scaled = val * (1000.0 / 260.0)
            out.append(f"{scaled:.1f}{',' if tok.endswith(',') else ''}")
            coord_idx += 1
        except ValueError:
            out.append(tok)
    return " ".join(out)


def get_circuit_specs(circuit_id: str | None) -> dict[str, Any]:
    """Return specs for a Jolpica ``circuitId`` with sensible defaults."""
    key = (circuit_id or "").lower().strip()
    if key in CIRCUIT_SPECS:
        spec = dict(CIRCUIT_SPECS[key])
        if key != "losail":
            spec["svg_path"] = scale_svg_path_to_1000(spec["svg_path"])
        return spec
    return {
        "short_name": circuit_id or "Circuit",
        "country": "",
        "laps": 56,
        "lap_length_km": 5.2,
        "race_distance_km": 305.0,
        "corners": 16,
        "overtake_zones": "Main Straight",
        "lap_record": None,
        "accent": "#E10600",
        "svg_path": scale_svg_path_to_1000(
            "M 75 185 L 175 140 L 275 105 L 335 140 L 295 195 L 185 215 L 95 205 Z"
        ),
    }
