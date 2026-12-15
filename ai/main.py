"""Dự báo nhiệt độ cho Node-RED."""
from fastapi import FastAPI
from pydantic import BaseModel, Field, FiniteFloat

from .predict import predict

app = FastAPI(title="Garage 19")


class History(BaseModel):
    history: list[FiniteFloat] = Field(min_length=12, max_length=12)


@app.post("/predict")
def forecast(body: History):
    return {"predictions": predict(body.history)}
