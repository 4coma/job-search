#!/usr/bin/env python3
"""
🔧 Async Extractor Service
Service d'extraction de contenu web utilisant Trafilatura
Compatible avec le job_search_crawler.js
"""

from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, HttpUrl
import trafilatura
import httpx
import uvicorn
from typing import Optional
import logging

# Configuration du logging
logging.basicConfig(
    level=logging.INFO,
    format='[%(asctime)s] [%(levelname)s] %(message)s'
)
logger = logging.getLogger(__name__)

app = FastAPI(
    title="Async Extractor Service",
    description="Service d'extraction de contenu web avec Trafilatura",
    version="1.0.0"
)

# CORS pour permettre les appels depuis le crawler Node.js
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


class ExtractionRequest(BaseModel):
    url: HttpUrl
    file_type: str = "html"
    language: Optional[str] = "fr"


class ExtractionResponse(BaseModel):
    url: str
    content: Optional[str]
    success: bool
    error: Optional[str] = None


@app.get("/")
def root():
    """Page d'accueil du service"""
    return {
        "service": "Async Extractor Service",
        "status": "running",
        "endpoints": {
            "/extract": "POST - Extrait le contenu principal d'une URL",
            "/health": "GET - Vérifie l'état du service"
        }
    }


@app.get("/health")
def health_check():
    """Vérification de l'état du service"""
    return {"status": "healthy", "service": "extractor"}


@app.post("/extract", response_model=ExtractionResponse)
async def extract_content(request: ExtractionRequest):
    """
    Extrait le contenu principal d'une URL avec Trafilatura
    
    Args:
        request: Contient l'URL, le type de fichier et la langue
        
    Returns:
        Le contenu extrait ou une erreur
    """
    url = str(request.url)
    logger.info(f"📥 Extraction demandée pour: {url}")
    
    try:
        # Téléchargement du contenu HTML
        async with httpx.AsyncClient(timeout=30.0, follow_redirects=True) as client:
            response = await client.get(url)
            response.raise_for_status()
            html_content = response.text
        
        # Extraction avec Trafilatura
        extracted = trafilatura.extract(
            html_content,
            include_links=False,
            include_images=False,
            include_tables=False,
            target_language=request.language,
            no_fallback=False
        )
        
        if not extracted:
            logger.warning(f"⚠️ Aucun contenu extrait pour {url}")
            return ExtractionResponse(
                url=url,
                content=None,
                success=False,
                error="Aucun contenu principal détecté"
            )
        
        logger.info(f"✅ Extraction réussie pour {url} ({len(extracted)} caractères)")
        
        return ExtractionResponse(
            url=url,
            content=extracted,
            success=True
        )
        
    except httpx.HTTPStatusError as e:
        error_msg = f"Erreur HTTP {e.response.status_code}"
        logger.error(f"❌ {error_msg} pour {url}")
        raise HTTPException(status_code=e.response.status_code, detail=error_msg)
        
    except httpx.RequestError as e:
        error_msg = f"Erreur de requête: {str(e)}"
        logger.error(f"❌ {error_msg} pour {url}")
        raise HTTPException(status_code=500, detail=error_msg)
        
    except Exception as e:
        error_msg = f"Erreur inattendue: {str(e)}"
        logger.error(f"❌ {error_msg} pour {url}")
        raise HTTPException(status_code=500, detail=error_msg)


if __name__ == "__main__":
    import os
    port = int(os.getenv('EXTRACTOR_SERVICE_PORT', '8002'))
    logger.info(f"🚀 Démarrage du service d'extraction Trafilatura sur le port {port}")
    uvicorn.run(
        app,
        host="0.0.0.0",
        port=port,
        log_level="info"
    )

